// controllers/admin.js
// Admin Control Center routes: live analytics API, member moderation, site banners,
// registration invite links, and one-time password reset tokens.

import express from "express";
import { requireAuth, requireAdmin } from "../middleware/auth.js";
import { getAllUsers, toggleUserBlocked, updateUserProfile, deleteUser } from "../models/users.js";
import { deleteAllUserSessions } from "../models/sessions.js";
import { createInvite, getAllInvites, deleteInvite } from "../models/invites.js";
import { createPasswordReset, getAllPasswordResets } from "../models/passwordResets.js";
import { getSiteBanner, updateSiteBanner } from "../models/banner.js";
import { getTotalRateLimitedCount } from "../middleware/rateLimiter.js";
import { getActiveGuests, getOnlineCount, removeActiveUser } from "../middleware/activity.js";
import { getRecentLogs } from "../middleware/logging.js";
import { getUserRecipeImages } from "../models/recipes.js";
import { deleteImageFiles } from "../middleware/upload.js";

function calculateUserStats(users) {
    let onlineCount = 0;
    let blockedCount = 0;
    for (const u of users) {
        if (u.isOnline) {
            onlineCount = onlineCount + 1;
        }
        if (u.isBlocked) {
            blockedCount = blockedCount + 1;
        }
    }
    return {
        onlineCount: onlineCount,
        blockedCount: blockedCount
    };
}

function findUserById(users, targetUserId) {
    for (const u of users) {
        if (u.id === targetUserId) {
            return u;
        }
    }
    return null;
}

function wantsJson(req) {
    if (req.xhr) {
        return true;
    }
    if (req.headers["content-type"] === "application/json") {
        return true;
    }
    if (req.headers.accept && req.headers.accept.includes("application/json")) {
        return true;
    }
    return false;
}

function formatDateTime(dateValue) {
    return new Date(dateValue).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

async function getDashboardData(req) {
    const users = await getAllUsers();
    const invites = await getAllInvites();
    const passwordResets = await getAllPasswordResets();
    const siteBanner = await getSiteBanner();
    const rateLimitedCount = getTotalRateLimitedCount();
    const stats = calculateUserStats(users);
    const activeGuests = getActiveGuests();
    const recentLogs = getRecentLogs();
    const baseUrl = `${req.protocol}://${req.get("host")}`;

    return {
        users: users,
        totalUsers: users.length,
        onlineCount: getOnlineCount(),
        onlineUsersCount: stats.onlineCount,
        blockedUsersCount: stats.blockedCount,
        rateLimitedCount: rateLimitedCount,
        invites: invites,
        passwordResets: passwordResets,
        banner: siteBanner,
        baseUrl: baseUrl,
        activeGuests: activeGuests,
        activeGuestsCount: activeGuests.length,
        recentLogs: recentLogs
    };
}

const adminRouter = express.Router();

// Require both authentication and admin privileges on every /admin route
adminRouter.use(requireAuth);
adminRouter.use(requireAdmin);

// JSON polling endpoint used by public/js/admin-dashboard.js every 10 seconds
adminRouter.get("/api/dashboard", async (req, res) => {
    try {
        const data = await getDashboardData(req);
        res.json({
            success: true,
            onlineCount: data.onlineCount,
            totalUsers: data.totalUsers,
            onlineUsersCount: data.onlineUsersCount,
            blockedUsersCount: data.blockedUsersCount,
            activeGuestsCount: data.activeGuestsCount,
            rateLimitedCount: data.rateLimitedCount,
            totalInvites: data.invites.length,
            users: data.users,
            guests: data.activeGuests,
            logs: data.recentLogs,
            invites: data.invites
        });
    } catch (err) {
        console.error("Dashboard API error:", err);
        res.status(500).json({ success: false, error: "Failed to load dashboard data" });
    }
});

adminRouter.get("/", async (req, res) => {
    const data = await getDashboardData(req);
    res.render("admin/dashboard", data);
});

adminRouter.get("/users", (req, res) => {
    res.redirect("/admin");
});

adminRouter.post("/banner", async (req, res) => {
    const { message, banner_type, is_active } = req.body;
    const activeBool = is_active === "on" || is_active === "true" || is_active === true;

    await updateSiteBanner(message, banner_type, activeBool);

    const data = await getDashboardData(req);
    let statusText = "published";
    if (!activeBool) {
        statusText = "updated (currently disabled)";
    }
    data.bannerSuccess = `Site banner ${statusText} successfully!`;
    res.render("admin/dashboard", data);
});

adminRouter.post("/banner/disable", async (req, res) => {
    const banner = await getSiteBanner();
    await updateSiteBanner(banner.message, banner.bannerType, false);

    const data = await getDashboardData(req);
    data.bannerSuccess = "Site announcement banner has been deactivated.";
    res.render("admin/dashboard", data);
});

adminRouter.post("/users/:id/edit", async (req, res) => {
    const targetUserId = parseInt(req.params.id, 10);
    const { username, first_name, last_name } = req.body;

    const data = await getDashboardData(req);

    const cleanUsername = (username || "").trim();
    const cleanFirstName = (first_name || "").trim();
    const cleanLastName = (last_name || "").trim();

    if (!cleanFirstName) {
        data.error = "First name is required.";
        return res.render("admin/dashboard", data);
    }

    if (!cleanUsername || cleanUsername.length < 3) {
        data.error = "Username must be at least 3 characters long.";
        return res.render("admin/dashboard", data);
    }

    const targetUser = findUserById(data.users, targetUserId);
    if (!targetUser) {
        data.error = "User not found.";
        return res.status(404).render("admin/dashboard", data);
    }

    try {
        await updateUserProfile(targetUserId, cleanUsername, cleanFirstName, cleanLastName);
    } catch (err) {
        if (err.code === "23505") {
            data.error = `Username "${cleanUsername}" is already taken by another account!`;
            return res.render("admin/dashboard", data);
        }
        data.error = "Failed to update member profile.";
        return res.render("admin/dashboard", data);
    }

    const updatedData = await getDashboardData(req);
    let displayName = cleanFirstName;
    if (cleanLastName) {
        displayName = displayName + " " + cleanLastName;
    }
    updatedData.actionSuccess = `Successfully updated User #${targetUserId}: ${displayName} (@${cleanUsername}).`;
    res.render("admin/dashboard", updatedData);
});

adminRouter.post("/users/:id/delete", async (req, res) => {
    const targetUserId = parseInt(req.params.id, 10);
    const data = await getDashboardData(req);

    const targetUser = findUserById(data.users, targetUserId);
    if (!targetUser) {
        return res.redirect("/admin");
    }

    if (targetUser.isAdmin) {
        data.error = "Administrators cannot be deleted.";
        return res.render("admin/dashboard", data);
    }

    const userImages = await getUserRecipeImages(targetUserId);
    await deleteUser(targetUserId);
    removeActiveUser(targetUserId);
    await deleteImageFiles(userImages);

    const updatedData = await getDashboardData(req);
    updatedData.actionSuccess = `User account "${targetUser.username}" (#${targetUserId}) has been permanently deleted.`;
    res.render("admin/dashboard", updatedData);
});

adminRouter.post("/users/:id/toggle-block", async (req, res) => {
    const targetUserId = parseInt(req.params.id, 10);
    const data = await getDashboardData(req);

    const targetUser = findUserById(data.users, targetUserId);
    if (!targetUser) {
        return res.redirect("/admin");
    }

    if (targetUser.isAdmin) {
        data.error = "Administrators cannot be blocked.";
        return res.render("admin/dashboard", data);
    }

    const wasBlocked = targetUser.isBlocked;
    await toggleUserBlocked(targetUserId);
    await deleteAllUserSessions(targetUserId);
    removeActiveUser(targetUserId);

    const updatedData = await getDashboardData(req);
    if (wasBlocked) {
        updatedData.actionSuccess = `Restored account access for "${targetUser.username}" (#${targetUserId}).`;
    } else {
        updatedData.actionSuccess = `Suspended account "${targetUser.username}" (#${targetUserId}) and revoked active sessions.`;
    }
    res.render("admin/dashboard", updatedData);
});

adminRouter.post("/users/:id/reset-password", async (req, res) => {
    const targetUserId = parseInt(req.params.id, 10);
    const data = await getDashboardData(req);

    const targetUser = findUserById(data.users, targetUserId);
    if (!targetUser) {
        data.error = "User not found.";
        return res.status(404).render("admin/dashboard", data);
    }

    if (targetUser.isAdmin) {
        data.error = "Administrator passwords must be updated directly from Change Password.";
        return res.render("admin/dashboard", data);
    }

    const reset = await createPasswordReset(targetUser.id);
    const resetUrl = `${req.protocol}://${req.get("host")}/reset-password?token=${reset.token}`;

    const updatedData = await getDashboardData(req);
    updatedData.resetSuccess = `Generated password reset link for "${targetUser.username}"!`;
    updatedData.resetUrl = resetUrl;

    res.render("admin/dashboard", updatedData);
});

adminRouter.get("/invites", (req, res) => {
    res.redirect("/admin#invites");
});

adminRouter.post("/invites", async (req, res) => {
    try {
        const rawName = req.body.name;
        const cleanName = (rawName || "").trim();
        const newInvite = await createInvite(cleanName, req.user.id);
        const inviteUrl = `${req.protocol}://${req.get("host")}/register?token=${newInvite.token}`;

        if (wantsJson(req)) {
            return res.json({
                success: true,
                inviteUrl: inviteUrl,
                invite: {
                    id: newInvite.id,
                    token: newInvite.token,
                    name: newInvite.name || "Unnamed invite",
                    createdBy: req.user.username,
                    status: "Active",
                    isActive: true,
                    isAccepted: false,
                    isExpired: false,
                    isUsable: true,
                    acceptedBy: "",
                    acceptedAt: null,
                    createdAt: formatDateTime(newInvite.created_at),
                    expiresAt: formatDateTime(newInvite.expires_at)
                }
            });
        }

        const updatedData = await getDashboardData(req);
        updatedData.inviteSuccess = newInvite.name ? `Invite created for "${newInvite.name}"!` : "Invite link created!";
        updatedData.inviteUrl = inviteUrl;

        res.render("admin/dashboard", updatedData);
    } catch (err) {
        console.error("Error creating invite:", err);
        if (wantsJson(req)) {
            return res.status(500).json({ success: false, error: "Failed to generate invite" });
        }
        res.redirect("/admin#invites");
    }
});

adminRouter.post("/invites/:id/delete", async (req, res) => {
    try {
        const inviteId = parseInt(req.params.id, 10);
        if (!Number.isNaN(inviteId)) {
            await deleteInvite(inviteId);
        }
        if (wantsJson(req)) {
            return res.json({ success: true, id: inviteId });
        }
        res.redirect("/admin#invites");
    } catch (err) {
        console.error("Error deleting invite:", err);
        if (wantsJson(req)) {
            return res.status(500).json({ success: false, error: "Failed to delete invite" });
        }
        res.redirect("/admin#invites");
    }
});

export default adminRouter;
