// controllers/users.js
// Handles invite-only registration, login/logout, password changes/resets, and member profiles.

import express from "express";
import bcrypt from "bcrypt";
import { createUser, findUser, findUserByEmail, updateUserPassword, getUserPasswordHash } from "../models/users.js";
import { createSession, deleteSession, deleteAllUserSessions, deleteOtherUserSessions } from "../models/sessions.js";
import { requireAuth } from "../middleware/auth.js";
import { loadUserProfile } from "../middleware/content.js";
import { authLimiter } from "../middleware/rateLimiter.js";
import { findValidInvite, markInviteUsed } from "../models/invites.js";
import { findValidPasswordReset, markPasswordResetUsed } from "../models/passwordResets.js";
import { removeActiveUser } from "../middleware/activity.js";

const CONTACT_EMAIL = "contact@recipes.jcardon.me";
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

function setSessionCookie(res, sessionId) {
    res.cookie("session_id", sessionId, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: SESSION_MAX_AGE_MS
    });
}

function renderRegisterFormError(res, invite, token, fields, errorMessage) {
    return res.render("users/register", {
        inviteOnly: false,
        token: token,
        inviteName: invite.name,
        email: fields.email,
        username: fields.username,
        first_name: fields.first_name,
        last_name: fields.last_name,
        error: errorMessage
    });
}

const usersRouter = express.Router();

usersRouter.get("/register", async (req, res) => {
    if (req.user) {
        return res.redirect("/");
    }
    const token = req.query.token;
    if (!token) {
        return res.render("users/register", {
            inviteOnly: true,
            contactEmail: CONTACT_EMAIL
        });
    }

    const invite = await findValidInvite(token);
    if (!invite) {
        return res.render("users/register", {
            inviteOnly: true,
            contactEmail: CONTACT_EMAIL,
            error: "This invitation link is invalid or has expired. Please request a new invite."
        });
    }

    res.render("users/register", {
        inviteOnly: false,
        token: token,
        inviteName: invite.name
    });
});

usersRouter.post("/register", authLimiter, async (req, res) => {
    const { token, email, username, password, confirmPassword, first_name, last_name } = req.body;
    if (!token) {
        return res.render("users/register", {
            inviteOnly: true,
            contactEmail: CONTACT_EMAIL,
            error: "Registration requires a valid invite link."
        });
    }

    const invite = await findValidInvite(token);
    if (!invite) {
        return res.render("users/register", {
            inviteOnly: true,
            contactEmail: CONTACT_EMAIL,
            error: "This invitation link is invalid or has expired."
        });
    }

    const cleanEmail = (email || "").trim().toLowerCase();
    const formFields = {
        email: cleanEmail || email,
        username: username,
        first_name: first_name,
        last_name: last_name
    };

    if (!cleanEmail || !cleanEmail.includes("@")) {
        return renderRegisterFormError(res, invite, token, formFields, "A valid email address is required!");
    }

    if (!first_name || first_name.trim().length === 0) {
        return renderRegisterFormError(res, invite, token, formFields, "First name is required!");
    }

    const cleanUsername = (username || "").trim();
    if (!cleanUsername || cleanUsername.length < 3) {
        return renderRegisterFormError(res, invite, token, formFields, "Username must be at least 3 characters long!");
    }

    if (password !== confirmPassword) {
        return renderRegisterFormError(res, invite, token, formFields, "Passwords do not match!");
    }

    if (!password || password.length < 12) {
        return renderRegisterFormError(res, invite, token, formFields, "Password must be at least 12 characters long!");
    }

    const existingUser = await findUser(cleanUsername);
    if (existingUser) {
        return renderRegisterFormError(
            res,
            invite,
            token,
            formFields,
            `The username "${cleanUsername}" is already taken! Please choose another.`
        );
    }

    const existingEmail = await findUserByEmail(cleanEmail);
    if (existingEmail) {
        return renderRegisterFormError(
            res,
            invite,
            token,
            formFields,
            `An account with the email "${cleanEmail}" already exists! Please log in instead.`
        );
    }

    let userId;
    try {
        userId = await createUser(cleanUsername, cleanEmail, password, first_name, last_name);
    } catch (err) {
        let errorMessage = "An error occurred while creating your account.";
        if (err.code === "23505") {
            if (err.constraint && err.constraint.includes("username")) {
                errorMessage = `The username "${cleanUsername}" is already taken! Please choose another.`;
            } else if (err.constraint && err.constraint.includes("email")) {
                errorMessage = `An account with the email "${cleanEmail}" already exists! Please log in instead.`;
            } else {
                errorMessage = "A user with that username or email already exists!";
            }
        }
        return renderRegisterFormError(res, invite, token, formFields, errorMessage);
    }

    await markInviteUsed(token, userId);

    const sessionId = await createSession(userId);
    setSessionCookie(res, sessionId);
    res.redirect("/");
});

usersRouter.get("/login", (req, res) => {
    if (req.user) {
        return res.redirect("/");
    }
    res.render("users/login");
});

usersRouter.post("/login", authLimiter, async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
        return res.render("users/login", {
            error: "Username and password are required!"
        });
    }
    const user = await findUser(username);
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
        return res.render("users/login", {
            username: username,
            error: "Invalid username or password."
        });
    }
    if (user.is_blocked) {
        return res.render("users/login", {
            error: "This account has been suspended by an administrator."
        });
    }
    const sessionId = await createSession(user.id);
    setSessionCookie(res, sessionId);
    res.redirect("/");
});

usersRouter.post("/logout", requireAuth, async (req, res) => {
    if (req.user && req.user.id) {
        removeActiveUser(req.user.id);
    }
    await deleteSession(req.session);
    res.clearCookie("session_id");
    res.redirect("/login");
});

usersRouter.get("/reset-password", async (req, res) => {
    const token = req.query.token;
    if (!token) {
        return res.render("users/reset-password", {
            error: "A valid password reset token is required."
        });
    }

    const reset = await findValidPasswordReset(token);
    if (!reset) {
        return res.render("users/reset-password", {
            error: "This password reset link is invalid or has expired."
        });
    }

    res.render("users/reset-password", {
        token: token,
        username: reset.username,
        email: reset.email
    });
});

usersRouter.post("/reset-password", authLimiter, async (req, res) => {
    const { token, password, confirmPassword } = req.body;
    if (!token) {
        return res.render("users/reset-password", {
            error: "A valid password reset token is required."
        });
    }

    const reset = await findValidPasswordReset(token);
    if (!reset) {
        return res.render("users/reset-password", {
            error: "This password reset link is invalid or has expired."
        });
    }

    if (password !== confirmPassword) {
        return res.render("users/reset-password", {
            token: token,
            username: reset.username,
            email: reset.email,
            error: "Passwords do not match!"
        });
    }

    if (!password || password.length < 12) {
        return res.render("users/reset-password", {
            token: token,
            username: reset.username,
            email: reset.email,
            error: "Password must be at least 12 characters long!"
        });
    }

    await updateUserPassword(reset.user_id, password);
    await markPasswordResetUsed(token);
    await deleteAllUserSessions(reset.user_id);
    removeActiveUser(reset.user_id);

    res.render("users/login", {
        success: "Your password has been reset successfully! Please log in with your new password."
    });
});

usersRouter.get("/account", requireAuth, (req, res) => {
    res.redirect(`/users/${req.user.id}`);
});

usersRouter.get("/profile", requireAuth, (req, res) => {
    res.redirect(`/users/${req.user.id}`);
});

usersRouter.get("/change-password", requireAuth, (req, res) => {
    res.render("users/change-password");
});

usersRouter.post("/change-password", requireAuth, authLimiter, async (req, res) => {
    const { currentPassword, newPassword, confirmPassword } = req.body;

    if (!currentPassword || !newPassword || !confirmPassword) {
        return res.render("users/change-password", {
            error: "All password fields are required."
        });
    }

    const currentHash = await getUserPasswordHash(req.user.id);
    if (!currentHash || !(await bcrypt.compare(currentPassword, currentHash))) {
        return res.render("users/change-password", {
            error: "Your current password is incorrect."
        });
    }

    if (newPassword !== confirmPassword) {
        return res.render("users/change-password", {
            error: "New passwords do not match."
        });
    }

    if (newPassword.length < 12) {
        return res.render("users/change-password", {
            error: "New password must be at least 12 characters long."
        });
    }

    if (currentPassword === newPassword) {
        return res.render("users/change-password", {
            error: "New password must be different from your current password."
        });
    }

    await updateUserPassword(req.user.id, newPassword);
    await deleteOtherUserSessions(req.user.id, req.session);

    res.render("users/change-password", {
        success: "Your password has been changed successfully!"
    });
});

usersRouter.all("/users/change-password", requireAuth, (req, res) => {
    res.redirect("/change-password");
});

usersRouter.get("/users/:id", loadUserProfile, (req, res) => {
    res.render("users/show");
});

export default usersRouter;
