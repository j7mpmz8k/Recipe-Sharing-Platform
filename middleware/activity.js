// middleware/activity.js
// Tracks online members and anonymous guests in memory (3-minute sliding window)
// and injects the live online counter and site announcement banner into templates.

import { updateUserLastActive } from "../models/users.js";
import { getSiteBanner } from "../models/banner.js";

// In-memory map of active visitor keys ("user:<id>" or "guest:<ip>") -> metadata
const activeVisitors = new Map();
const MAX_ACTIVE_VISITORS = 5000;

// Throttles DB writes so last_active_at updates at most once per minute per user
const lastDbUpdateByUser = new Map();

// Visitors are counted as online if they made a request within the last 3 minutes
const ACTIVE_WINDOW_MS = 3 * 60 * 1000;

// Periodically evict expired visitor and throttle entries every 60 seconds
const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, visitor] of activeVisitors.entries()) {
        if ((now - visitor.lastSeen) > ACTIVE_WINDOW_MS) {
            activeVisitors.delete(key);
        }
    }
    for (const [userId, lastTime] of lastDbUpdateByUser.entries()) {
        if ((now - lastTime) > ACTIVE_WINDOW_MS) {
            lastDbUpdateByUser.delete(userId);
        }
    }
}, 60 * 1000);

if (cleanupInterval.unref) {
    cleanupInterval.unref();
}

// Converts a raw User-Agent header into a short, readable device/OS label
function simplifyDevice(ua) {
    const lower = ua.toLowerCase();
    if (lower.includes("iphone") || lower.includes("ipad")) {
        return "Apple iOS";
    }
    if (lower.includes("android")) {
        return "Android";
    }
    if (lower.includes("macintosh") || lower.includes("mac os")) {
        return "macOS";
    }
    if (lower.includes("windows")) {
        return "Windows PC";
    }
    if (lower.includes("linux")) {
        return "Linux";
    }
    return "Web Browser";
}

// Returns a normalized client IP using Express's trusted proxy setting ("trust proxy" = 1).
// Never reads raw client headers directly, preventing IP spoofing and log injection.
export function getClientIp(req) {
    let ip = req.ip;
    if (!ip && req.socket) {
        ip = req.socket.remoteAddress;
    }
    if (!ip) {
        return "127.0.0.1";
    }
    if (ip.startsWith("::ffff:")) {
        ip = ip.slice(7);
    }
    if (ip === "::1") {
        return "127.0.0.1";
    }
    return ip;
}

export function getOnlineCount() {
    const now = Date.now();
    let count = 0;
    for (const visitor of activeVisitors.values()) {
        if ((now - visitor.lastSeen) <= ACTIVE_WINDOW_MS) {
            count = count + 1;
        }
    }
    if (count === 0) {
        return 1;
    }
    return count;
}

export function getActiveGuests() {
    const now = Date.now();
    const guests = [];
    for (const visitor of activeVisitors.values()) {
        if (visitor.type === "guest" && (now - visitor.lastSeen) <= ACTIVE_WINDOW_MS) {
            const secondsAgo = Math.max(0, Math.round((now - visitor.lastSeen) / 1000));
            let timeAgo = "Just now";
            if (secondsAgo >= 60) {
                timeAgo = `${Math.floor(secondsAgo / 60)}m ago`;
            } else if (secondsAgo > 5) {
                timeAgo = `${secondsAgo}s ago`;
            }

            guests.push({
                ip: visitor.ip,
                lastSeen: timeAgo,
                lastPath: visitor.lastPath || "/",
                device: simplifyDevice(visitor.userAgent)
            });
        }
    }
    return guests;
}

export function removeActiveUser(userId) {
    if (userId) {
        activeVisitors.delete("user:" + userId);
    }
}

export async function trackActivity(req, res, next) {
    // Skip background polling and container healthcheck endpoints
    switch (req.path) {
        case "/health":
        case "/api/online-count":
        case "/admin/api/dashboard":
            return next();
    }

    const userAgent = req.get("user-agent") || "";
    const uaLower = userAgent.toLowerCase();

    // Ignore automated uptime monitors and CLI health probes
    const isUptimeBot = (
        userAgent.startsWith("curl/") ||
        uaLower.includes("healthcheck") ||
        uaLower.includes("uptimerobot") ||
        uaLower.includes("pingdom") ||
        uaLower.includes("betteruptime") ||
        uaLower.includes("uptime-kuma") ||
        uaLower.includes("statuscake")
    );

    if (!isUptimeBot) {
        const now = Date.now();
        const ip = getClientIp(req);

        if (req.user && req.user.id) {
            const userKey = "user:" + req.user.id;
            activeVisitors.set(userKey, {
                type: "user",
                userId: req.user.id,
                username: req.user.username,
                firstName: req.user.first_name,
                ip: ip,
                lastSeen: now,
                lastPath: req.originalUrl || req.path
            });

            // Remove any prior guest entry from the same IP to avoid double-counting
            activeVisitors.delete("guest:" + ip);

            const lastDbTime = lastDbUpdateByUser.get(req.user.id);
            if (!lastDbTime || (now - lastDbTime) > 60 * 1000) {
                lastDbUpdateByUser.set(req.user.id, now);
                updateUserLastActive(req.user.id).catch((err) => {
                    console.error("Failed to update last_active_at for user:", req.user.id, err);
                });
            }
        } else {
            const guestKey = "guest:" + ip;
            if (activeVisitors.has(guestKey) || activeVisitors.size < MAX_ACTIVE_VISITORS) {
                activeVisitors.set(guestKey, {
                    type: "guest",
                    ip: ip,
                    lastSeen: now,
                    lastPath: req.originalUrl || req.path,
                    userAgent: userAgent
                });
            }
        }
    }

    // Provide the live online count and announcement banner to all Handlebars views
    res.locals.onlineCount = getOnlineCount();
    try {
        res.locals.siteBanner = await getSiteBanner();
    } catch {
        res.locals.siteBanner = null;
    }

    next();
}
