//! Native verification always precedes a device-key read. Password material
//! stays in the operating system's authentication UI.
use crate::error::{AppError, AppResult};

pub(crate) fn available() -> bool {
    #[cfg(target_os = "macos")]
    unsafe {
        use objc2_local_authentication::{LAContext, LAPolicy};
        LAContext::new()
            .canEvaluatePolicy_error(LAPolicy::DeviceOwnerAuthentication)
            .is_ok()
    }
    #[cfg(windows)]
    {
        use windows::Security::Credentials::UI::{
            UserConsentVerifier, UserConsentVerifierAvailability,
        };
        with_winrt(|| UserConsentVerifier::CheckAvailabilityAsync()?.join())
            .is_ok_and(|result| result == UserConsentVerifierAvailability::Available)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        false
    }
}

pub(crate) fn verify(_window: usize) -> AppResult<()> {
    #[cfg(target_os = "macos")]
    {
        use objc2::runtime::Bool;
        use objc2_foundation::{NSError, NSString};
        use objc2_local_authentication::{LAContext, LAPolicy};
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        let reply = block2::RcBlock::new(move |success: Bool, _: *mut NSError| {
            let _ = sender.send(success.as_bool());
        });
        // LAContext is retained until the callback settles or we invalidate it.
        let context = unsafe { LAContext::new() };
        unsafe {
            context.evaluatePolicy_localizedReason_reply(
                LAPolicy::DeviceOwnerAuthentication,
                &NSString::from_str("Unlock Tunnelde"),
                &reply,
            );
        }
        let result = receiver.recv_timeout(std::time::Duration::from_secs(120));
        unsafe {
            context.invalidate();
        }
        if result == Ok(true) {
            return Ok(());
        }
    }
    #[cfg(windows)]
    {
        use windows::Security::Credentials::UI::{
            UserConsentVerificationResult, UserConsentVerifier,
        };
        use windows::Win32::{Foundation::HWND, System::WinRT::IUserConsentVerifierInterop};
        let result = with_winrt(|| {
            let interop =
                windows_core::factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
            let request: windows_future::IAsyncOperation<UserConsentVerificationResult> = unsafe {
                interop.RequestVerificationForWindowAsync(
                    HWND(_window as *mut _),
                    &windows_core::HSTRING::from("Unlock Tunnelde"),
                )?
            };
            request.join()
        });
        if result.is_ok_and(|result| result == UserConsentVerificationResult::Verified) {
            return Ok(());
        }
    }
    Err(AppError::validation("appSecurity.systemVerificationFailed"))
}

#[cfg(target_os = "macos")]
pub(crate) fn screen_locked() -> bool {
    use std::ffi::{c_char, c_void};
    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        fn CGSessionCopyCurrentDictionary() -> *const c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFStringCreateWithCString(
            allocator: *const c_void,
            value: *const c_char,
            encoding: u32,
        ) -> *const c_void;
        fn CFDictionaryGetValue(dictionary: *const c_void, key: *const c_void) -> *const c_void;
        fn CFBooleanGetValue(value: *const c_void) -> bool;
        fn CFRelease(value: *const c_void);
    }
    unsafe {
        let session = CGSessionCopyCurrentDictionary();
        if session.is_null() {
            return true;
        }
        let key = CFStringCreateWithCString(
            std::ptr::null(),
            c"CGSSessionScreenIsLocked".as_ptr(),
            0x08000100,
        );
        let value = CFDictionaryGetValue(session, key);
        let locked = !value.is_null() && CFBooleanGetValue(value);
        CFRelease(key);
        CFRelease(session);
        locked
    }
}

#[cfg(windows)]
fn with_winrt<T>(operation: impl FnOnce() -> windows_core::Result<T>) -> windows_core::Result<T> {
    use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};

    unsafe {
        RoInitialize(RO_INIT_MULTITHREADED)?;
    }
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe {
                RoUninitialize();
            }
        }
    }
    let _apartment = Apartment;
    operation()
}

#[cfg(windows)]
pub(crate) fn screen_locked() -> bool {
    use windows::Win32::System::RemoteDesktop::{
        WTSFreeMemory, WTSQuerySessionInformationW, WTSSessionInfoEx, WTSINFOEXW,
        WTS_CURRENT_SESSION, WTS_SESSIONSTATE_LOCK,
    };
    let mut buffer = windows_core::PWSTR::null();
    let mut length = 0;
    unsafe {
        if WTSQuerySessionInformationW(
            None,
            WTS_CURRENT_SESSION,
            WTSSessionInfoEx,
            &mut buffer,
            &mut length,
        )
        .is_err()
        {
            return false;
        }
        let locked = !buffer.is_null() && length as usize >= std::mem::size_of::<WTSINFOEXW>() && {
            let info = &*buffer.0.cast::<WTSINFOEXW>();
            info.Level == 1
                && info.Data.WTSInfoExLevel1.SessionFlags == WTS_SESSIONSTATE_LOCK as i32
        };
        WTSFreeMemory(buffer.0.cast());
        locked
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn screen_locked() -> bool {
    let Some(session) = std::env::var_os("XDG_SESSION_ID") else {
        return false;
    };
    std::process::Command::new("loginctl")
        .args(["show-session"])
        .arg(session)
        .args(["--property=LockedHint", "--value"])
        .output()
        .is_ok_and(|output| output.status.success() && output.stdout.starts_with(b"yes"))
}
