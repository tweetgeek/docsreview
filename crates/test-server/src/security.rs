//! Who may use the API: only requests addressed to this machine that carry the token.

/// Whether the `Host` header names this server. Web pages that reach it under
/// another name are refused.
pub(crate) fn host_allowed(host: Option<&[u8]>, port: u16) -> bool {
    host.is_some_and(|host| {
        ["127.0.0.1", "localhost"]
            .iter()
            .any(|name| host == format!("{name}:{port}").as_bytes())
    })
}

/// Whether the `Authorization` header carries the token.
pub(crate) fn authorized(authorization: Option<&[u8]>, token: &str) -> bool {
    authorization
        .and_then(|value| value.strip_prefix(b"Bearer "))
        .is_some_and(|provided| same(provided, token.as_bytes()))
}

/// Compares in a time that does not depend on where the first difference is.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |all, (x, y)| all | (x ^ y)) == 0
}
