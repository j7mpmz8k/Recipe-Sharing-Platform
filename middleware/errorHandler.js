// middleware/errorHandler.js
// Renders friendly 403/404 pages for browser navigation and JSON payloads for fetch() calls.

function acceptsJson(req) {
    return Boolean(req.headers.accept && req.headers.accept.includes("application/json"));
}

export function notFoundHandler(req, res, next) {
    if (acceptsJson(req)) {
        return res.status(404).json({ error: "Not found" });
    }
    res.status(404).render("not-found");
}

export function errorHandler(err, req, res, next) {
    switch (err.status) {
        case 403:
            if (acceptsJson(req)) {
                return res.status(403).json({ error: "Forbidden" });
            }
            return res.status(403).render("unauthorized");
        case 404:
            if (acceptsJson(req)) {
                return res.status(404).json({ error: "Not found" });
            }
            return res.status(404).render("not-found");
        default:
            console.error("Server Error:", err);
            return next(err);
    }
}
