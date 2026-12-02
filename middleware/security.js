// middleware/security.js
// Sets defensive HTTP response headers (including Content-Security-Policy) and blocks
// cross-origin state-changing requests (CSRF) using browser Origin / Sec-Fetch-Site headers.

const CSP_DIRECTIVES = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'"
].join("; ");

export function securityHeaders(req, res, next) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-XSS-Protection", "0");
    res.setHeader("Content-Security-Policy", CSP_DIRECTIVES);
    if (process.env.NODE_ENV === "production") {
        res.setHeader("Strict-Transport-Security", "max-age=31536000");
    }
    next();
}

// Rejects cross-origin POST/PUT/PATCH/DELETE requests before route handlers or file uploads run
export function verifySameOrigin(req, res, next) {
    switch (req.method) {
        case "GET":
        case "HEAD":
        case "OPTIONS":
            return next();
    }

    const secFetchSite = req.headers["sec-fetch-site"];
    if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
        return next({ status: 403 });
    }

    const expectedHost = req.get("host");
    const sourceUrl = req.headers.origin || req.headers.referer;
    if (!sourceUrl && !secFetchSite) {
        return next({ status: 403 });
    }

    if (expectedHost && sourceUrl) {
        try {
            const parsed = new URL(sourceUrl);
            if (parsed.host !== expectedHost) {
                return next({ status: 403 });
            }
        } catch {
            return next({ status: 403 });
        }
    }

    next();
}
