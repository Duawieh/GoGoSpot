// ---- HTTP 客户端 ----

// 只做一件事：GET 一个 http(s) 地址，返回状态码和响应体。
// 超时和大小都由调用方给上限；不重试、不解析协议，调用方自己看 type。

struct HttpReply {
    bool   ok = false;      // 请求完整走完，不代表 2xx
    int    status = 0;
    string body;
};

// 只接受 http / https；顺带把主机、端口、路径拆出来
static bool crackHttpUrl(const wstring& url, bool& https, wstring& host,
                         WORD& port, wstring& path) {
    URL_COMPONENTS uc{};
    uc.dwStructSize      = sizeof(uc);
    uc.dwSchemeLength    = (DWORD)-1;
    uc.dwHostNameLength  = (DWORD)-1;
    uc.dwUrlPathLength   = (DWORD)-1;
    uc.dwExtraInfoLength = (DWORD)-1;
    if (!WinHttpCrackUrl(url.c_str(), (DWORD)url.size(), 0, &uc)) return false;
    if (uc.nScheme != INTERNET_SCHEME_HTTP && uc.nScheme != INTERNET_SCHEME_HTTPS) return false;

    https = (uc.nScheme == INTERNET_SCHEME_HTTPS);
    host.assign(uc.lpszHostName, uc.dwHostNameLength);
    port = uc.nPort;
    path.assign(uc.lpszUrlPath, uc.dwUrlPathLength);
    if (uc.dwExtraInfoLength > 0) path.append(uc.lpszExtraInfo, uc.dwExtraInfoLength);
    if (path.empty()) path = L"/";
    return true;
}

// extraHeaders 要写成 "Name: value\r\n" 的形式，可以给多行
static HttpReply httpGetText(const wstring& url, int timeoutMs, size_t maxBytes,
                             const wstring& extraHeaders = wstring()) {
    HttpReply r;
    bool https = false;
    wstring host, path;
    WORD port = 0;
    if (!crackHttpUrl(url, https, host, port, path)) return r;

    HINTERNET ses = WinHttpOpen(L"GoGoSpot/1.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                                WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!ses) return r;
    WinHttpSetTimeouts(ses, timeoutMs, timeoutMs, timeoutMs, timeoutMs);

    HINTERNET con = WinHttpConnect(ses, host.c_str(), port, 0);
    if (con) {
        HINTERNET req = WinHttpOpenRequest(con, L"GET", path.c_str(), nullptr,
                                           WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                                           https ? WINHTTP_FLAG_SECURE : 0);
        if (req) {
            const wchar_t* hdr = extraHeaders.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS
                                                      : extraHeaders.c_str();
            DWORD hdrLen = extraHeaders.empty() ? 0 : (DWORD)extraHeaders.size();
            if (WinHttpSendRequest(req, hdr, hdrLen, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
                WinHttpReceiveResponse(req, nullptr)) {
                DWORD status = 0, len = sizeof(status);
                WinHttpQueryHeaders(req,
                                    WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                                    WINHTTP_HEADER_NAME_BY_INDEX, &status, &len,
                                    WINHTTP_NO_HEADER_INDEX);
                r.status = (int)status;

                char buf[8192];
                DWORD got = 0;
                while (r.body.size() < maxBytes &&
                       WinHttpReadData(req, buf, sizeof(buf), &got) && got > 0) {
                    r.body.append(buf, got);
                }
                r.ok = true;
            }
            WinHttpCloseHandle(req);
        }
        WinHttpCloseHandle(con);
    }
    WinHttpCloseHandle(ses);
    return r;
}
