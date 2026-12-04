//! HTTP/1 forward proxy on the application's existing Hyper/Tokio stack.
use super::transport::{ConnectError, Metered};
use super::{
    contract::valid_host,
    socks::{ConnectRequest, Destination, HANDSHAKE_TIMEOUT},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use http_body_util::{combinators::UnsyncBoxBody, BodyExt, Empty};
use hyper::{
    body::{Bytes, Incoming},
    header::{self, HeaderMap, HeaderName, HeaderValue},
    service::service_fn,
    upgrade::{self, OnUpgrade},
    Method, Request, Response, StatusCode, Uri,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::{convert::Infallible, future::Future, sync::Mutex};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    task::JoinHandle,
};

type Body = UnsyncBoxBody<Bytes, hyper::Error>;

fn reply(status: StatusCode) -> Response<Body> {
    let mut response = Response::new(Empty::new().map_err(|never| match never {}).boxed_unsync());
    *response.status_mut() = status;
    if status == StatusCode::PROXY_AUTHENTICATION_REQUIRED {
        response.headers_mut().insert(
            header::PROXY_AUTHENTICATE,
            HeaderValue::from_static("Basic realm=\"Tunnelde\""),
        );
    }
    response
}

fn authorized(headers: &HeaderMap, verify: &impl Fn(&str, &str) -> bool) -> bool {
    let mut values = headers.get_all(header::PROXY_AUTHORIZATION).iter();
    let Some(value) = values.next().and_then(|value| value.to_str().ok()) else {
        return false;
    };
    if values.next().is_some() {
        return false;
    }
    let Some((scheme, token)) = value.trim().split_once(' ') else {
        return false;
    };
    if !scheme.eq_ignore_ascii_case("basic") {
        return false;
    }
    let Ok(decoded) = STANDARD.decode(token.trim()) else {
        return false;
    };
    std::str::from_utf8(&decoded)
        .ok()
        .and_then(|value| value.split_once(':'))
        .is_some_and(|(user, password)| verify(user, password))
}

fn target(uri: &Uri, connect: bool) -> Option<ConnectRequest> {
    if connect {
        if uri.scheme().is_some() || uri.path_and_query().is_some() {
            return None;
        }
    } else if uri.scheme_str() != Some("http") {
        return None;
    }
    let authority = uri.authority()?;
    if authority.as_str().contains('@') {
        return None;
    }
    let raw_host = authority.host();
    let host = raw_host
        .strip_prefix('[')
        .and_then(|host| host.strip_suffix(']'))
        .unwrap_or(raw_host);
    let port = if let Some(port) = authority.port_u16() {
        port
    } else if !connect && authority.as_str() == raw_host {
        80
    } else {
        return None;
    };
    if port == 0 {
        return None;
    }
    let destination = if let Ok(ip) = host.parse() {
        Destination::Ip(ip)
    } else if host.is_ascii() && valid_host(host) && !host.contains([':', '%']) {
        Destination::Domain(host.into())
    } else {
        return None;
    };
    Some(ConnectRequest { destination, port })
}

fn strip_hop_headers(headers: &mut HeaderMap) {
    let named: Vec<_> = headers
        .get_all(header::CONNECTION)
        .iter()
        .flat_map(|value| value.as_bytes().split(|b| *b == b','))
        .filter_map(|name| HeaderName::from_bytes(name.trim_ascii()).ok())
        .collect();
    for name in named {
        headers.remove(name);
    }
    for name in [
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "proxy-connection",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
    ] {
        headers.remove(name);
    }
}

#[derive(Default)]
struct Exchange {
    driver: Option<JoinHandle<()>>,
    tunnel: Option<(OnUpgrade, Metered)>,
}

impl Drop for Exchange {
    fn drop(&mut self) {
        if let Some(driver) = &self.driver {
            driver.abort();
        }
    }
}

async fn forward<F: Future<Output = Result<Metered, ConnectError>>>(
    mut request: Request<Incoming>,
    allow_none: bool,
    verify: &impl Fn(&str, &str) -> bool,
    open: &impl Fn(ConnectRequest) -> F,
    exchange: &Mutex<Exchange>,
) -> Response<Body> {
    if !allow_none && !authorized(request.headers(), verify) {
        return reply(StatusCode::PROXY_AUTHENTICATION_REQUIRED);
    }
    let connect = request.method() == Method::CONNECT;
    if connect
        && (request.headers().contains_key(header::TRANSFER_ENCODING)
            || request
                .headers()
                .get(header::CONTENT_LENGTH)
                .is_some_and(|value| value != "0"))
    {
        return reply(StatusCode::BAD_REQUEST);
    }
    let Some(target) = target(request.uri(), connect) else {
        return reply(StatusCode::BAD_REQUEST);
    };
    let upstream = match open(target).await {
        Ok(upstream) => upstream,
        Err(ConnectError::Rejected) => return reply(StatusCode::FORBIDDEN),
        Err(ConnectError::Unavailable) => return reply(StatusCode::BAD_GATEWAY),
    };
    if connect {
        exchange.lock().unwrap().tunnel = Some((upgrade::on(&mut request), upstream));
        return reply(StatusCode::OK);
    }
    let authority = request.uri().authority().unwrap().as_str();
    let Ok(host) = HeaderValue::from_str(authority) else {
        return reply(StatusCode::BAD_REQUEST);
    };
    // Use the absolute request URI as the source of truth for both routing and Host.
    let path = request.uri().path();
    let origin = if let Some(query) = request.uri().query() {
        format!("{path}?{query}")
    } else {
        path.to_owned()
    };
    let Ok(uri) = origin.parse() else {
        return reply(StatusCode::BAD_REQUEST);
    };
    *request.uri_mut() = uri;
    *request.version_mut() = hyper::Version::HTTP_11;
    strip_hop_headers(request.headers_mut());
    request.headers_mut().insert(header::HOST, host);
    request
        .headers_mut()
        .insert(header::CONNECTION, HeaderValue::from_static("close"));
    let request = request.map(|body| {
        body.map_frame(|mut frame| {
            if let Some(trailers) = frame.trailers_mut() {
                trailers.clear();
            }
            frame
        })
    });
    let Ok((mut sender, driver)) =
        hyper::client::conn::http1::handshake(TokioIo::new(upstream)).await
    else {
        return reply(StatusCode::BAD_GATEWAY);
    };
    exchange.lock().unwrap().driver = Some(tokio::spawn(async move {
        let _ = driver.await;
    }));
    let Ok(mut response) = sender.send_request(request).await else {
        return reply(StatusCode::BAD_GATEWAY);
    };
    if response.status() == StatusCode::SWITCHING_PROTOCOLS {
        return reply(StatusCode::BAD_GATEWAY);
    }
    strip_hop_headers(response.headers_mut());
    response.map(|body| {
        body.map_frame(|mut frame| {
            if let Some(trailers) = frame.trailers_mut() {
                trailers.clear();
            }
            frame
        })
        .boxed_unsync()
    })
}

pub(super) async fn serve<S, F>(
    socket: S,
    allow_none: bool,
    verify: impl Fn(&str, &str) -> bool,
    open: impl Fn(ConnectRequest) -> F,
) where
    S: AsyncRead + AsyncWrite + Send + Unpin + 'static,
    F: Future<Output = Result<Metered, ConnectError>>,
{
    let exchange = Mutex::new(Exchange::default());
    let app = service_fn(|request| async {
        Ok::<_, Infallible>(forward(request, allow_none, &verify, &open, &exchange).await)
    });
    // One request per TCP connection keeps auth and route ownership explicit.
    // Hyper still frames and streams the entire request and response bodies.
    let _ = hyper::server::conn::http1::Builder::new()
        .keep_alive(false)
        .max_buf_size(32 * 1024)
        .timer(TokioTimer::new())
        .header_read_timeout(HANDSHAKE_TIMEOUT)
        .serve_connection(TokioIo::new(socket), app)
        .with_upgrades()
        .await;
    let mut exchange = exchange.into_inner().unwrap();
    if let Some((upgrade, mut upstream)) = exchange.tunnel.take() {
        if let Ok(client) = upgrade.await {
            let _ = tokio::io::copy_bidirectional(&mut TokioIo::new(client), &mut upstream).await;
        }
    }
}

#[cfg(test)]
mod tests;
