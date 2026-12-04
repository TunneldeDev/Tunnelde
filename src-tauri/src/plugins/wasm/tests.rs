use super::*;

const ECHO: &str = r#"
    (module
        (memory (export "memory") 5)
        (func (export "tunnelde_call") (param $in i32) (param $len i32)
            (param $out i32) (param $cap i32) (result i32)
            (local $i i32)
            (block $done
                (loop $copy
                    (br_if $done (i32.ge_u (local.get $i) (local.get $len)))
                    (i32.store8
                        (i32.add (local.get $out) (local.get $i))
                        (i32.load8_u (i32.add (local.get $in) (local.get $i))))
                    (local.set $i (i32.add (local.get $i) (i32.const 1)))
                    (br $copy)))
            (local.get $len))
    )
"#;

#[test]
fn echoes_the_request_back() {
    let plugin = WasmPlugin::load(ECHO.as_bytes()).expect("compile echo module");
    assert_eq!(
        plugin.call(r#"{"ok":true}"#).expect("call echo module"),
        r#"{"ok":true}"#
    );
}

#[test]
fn rejects_a_module_without_the_entry_export() {
    let wat = r#"(module (memory (export "memory") 5))"#;
    let plugin = WasmPlugin::load(wat.as_bytes()).expect("compile empty module");
    let error = plugin.call("{}").expect_err("missing entry export");
    assert!(error.to_string().contains("plugin.wasm.noEntry"));
}

#[test]
fn terminates_infinite_guest_code_and_rejects_excessive_memory() {
    let infinite = r#"(module (memory (export "memory") 5)
        (func (export "tunnelde_call") (param i32 i32 i32 i32) (result i32)
            (loop $forever (br $forever)) (i32.const 0)))"#;
    let plugin = WasmPlugin::load(infinite.as_bytes()).unwrap();
    let started = std::time::Instant::now();
    let error = plugin.call("{}").unwrap_err();
    assert!(error.to_string().contains("fuel"), "{error}");
    assert!(started.elapsed() < std::time::Duration::from_secs(5));
    let excessive = r#"(module (memory (export "memory") 1025)
        (func (export "tunnelde_call") (param i32 i32 i32 i32) (result i32) (i32.const 0)))"#;
    let plugin = WasmPlugin::load(excessive.as_bytes()).unwrap();
    assert!(plugin.call("{}").is_err());
}
