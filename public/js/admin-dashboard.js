// public/js/admin-dashboard.js
// Browser script loaded exclusively on /admin (views/admin/dashboard.hbs).
// Uses safe DOM element creation (.textContent) rather than .innerHTML so untrusted
// visitor URLs, User-Agents, or names can never execute scripts in an admin session.

// Helper to create a DOM element with an optional class string and safe plain-text content
function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) {
        el.className = className;
    }
    if (text !== undefined && text !== null) {
        el.textContent = String(text);
    }
    return el;
}

// -----------------------------------------------------------------
// 1. Edit Member Profile Modal Controls
// -----------------------------------------------------------------
function openEditUserModal(id, username, firstName, lastName) {
    const modal = document.getElementById("editUserModalBackdrop");
    const form = document.getElementById("editUserForm");
    const title = document.getElementById("editUserModalTitle");
    const uInput = document.getElementById("edit_username");
    const fnInput = document.getElementById("edit_first_name");
    const lnInput = document.getElementById("edit_last_name");

    if (form) {
        form.action = "/admin/users/" + encodeURIComponent(id) + "/edit";
    }
    if (title) {
        title.textContent = "Edit Profile (User #" + id + ")";
    }
    if (uInput) {
        uInput.value = username || "";
    }
    if (fnInput) {
        fnInput.value = firstName || "";
    }
    if (lnInput) {
        lnInput.value = lastName || "";
    }
    if (modal) {
        modal.classList.add("is-open");
    }
}

function closeEditUserModal() {
    const modal = document.getElementById("editUserModalBackdrop");
    if (modal) {
        modal.classList.remove("is-open");
    }
}

// -----------------------------------------------------------------
// 2. Safe Row Builders (Match admin.css Classes & Support Dark Mode)
// -----------------------------------------------------------------
function renderUserStatusBadge(statusCell, user) {
    statusCell.textContent = "";
    let badgeClass = "admin-badge-offline";
    let dotClass = "admin-dot-sm admin-dot-gray";
    let label = "Offline";

    if (user.isBlocked) {
        badgeClass = "admin-badge-suspended";
        dotClass = "admin-dot-sm admin-dot-red";
        label = "Suspended";
    } else if (user.isOnline) {
        badgeClass = "admin-badge-online";
        dotClass = "admin-dot-sm admin-dot-green";
        label = "Online now";
    }

    const badge = createEl("span", badgeClass);
    badge.appendChild(createEl("span", dotClass));
    badge.appendChild(document.createTextNode(" " + label));
    statusCell.appendChild(badge);
}

function buildGuestRow(guest) {
    const tr = document.createElement("tr");
    tr.appendChild(createEl("td", "admin-guest-ip", guest.ip));
    tr.appendChild(createEl("td", "admin-guest-active", "● " + guest.lastSeen));
    tr.appendChild(createEl("td", "admin-guest-path", guest.lastPath));
    tr.appendChild(createEl("td", "text-muted", guest.device));
    return tr;
}

function buildLogRow(log) {
    const tr = createEl("tr", "admin-logs-row");
    tr.appendChild(createEl("td", "admin-logs-cell text-muted", log.time));
    tr.appendChild(createEl("td", "admin-logs-cell admin-guest-ip", log.ip));

    const userTd = createEl("td", "admin-logs-cell");
    if (log.isUser) {
        userTd.appendChild(createEl("span", "admin-logs-user-badge", log.user));
    } else {
        userTd.appendChild(createEl("span", "text-muted", "guest"));
    }
    tr.appendChild(userTd);

    let methodClass = "admin-method-success";
    let statusBadgeVariant = "status-badge-active";
    if (log.isRedirect) {
        methodClass = "admin-method-redirect";
        statusBadgeVariant = "status-badge-used";
    } else if (log.isClientError) {
        methodClass = "admin-method-client-error";
        statusBadgeVariant = "status-badge-admin";
    } else if (log.isServerError) {
        methodClass = "admin-method-server-error";
        statusBadgeVariant = "status-badge-suspended";
    }

    const methodTd = createEl("td", "admin-logs-cell");
    methodTd.appendChild(createEl("span", methodClass, log.method));
    tr.appendChild(methodTd);

    tr.appendChild(createEl("td", "admin-logs-path-cell", log.path));

    const statusTd = createEl("td", "admin-logs-cell");
    const statusPill = createEl("span", "admin-logs-status-pill " + statusBadgeVariant, log.status);
    if (log.statusHint) {
        statusPill.title = log.statusHint;
    }
    statusTd.appendChild(statusPill);
    tr.appendChild(statusTd);

    tr.appendChild(createEl("td", "admin-logs-cell admin-table-right text-muted", log.duration));
    return tr;
}

function buildInviteRow(inv) {
    const tr = document.createElement("tr");
    tr.id = "invite-row-" + inv.id;

    const nameTd = document.createElement("td");
    nameTd.appendChild(createEl("strong", "", inv.name));
    tr.appendChild(nameTd);

    let statusVariant = "status-badge-active";
    if (inv.isAccepted) {
        statusVariant = "status-badge-used";
    } else if (inv.isExpired) {
        statusVariant = "status-badge-expired";
    }
    const statusTd = document.createElement("td");
    statusTd.appendChild(createEl("span", "status-badge " + statusVariant, inv.status));
    tr.appendChild(statusTd);

    const acceptedTd = document.createElement("td");
    if (inv.acceptedBy) {
        acceptedTd.appendChild(createEl("div", "", inv.acceptedBy));
        if (inv.acceptedAt) {
            acceptedTd.appendChild(createEl("div", "admin-hint-text", inv.acceptedAt));
        }
    } else {
        acceptedTd.appendChild(createEl("span", "text-muted", "-"));
    }
    tr.appendChild(acceptedTd);

    tr.appendChild(createEl("td", "text-muted", inv.createdAt));
    tr.appendChild(createEl("td", "text-muted", inv.expiresAt));

    const actionsTd = createEl("td", "admin-table-right");
    const actionsWrap = createEl("div", "admin-table-actions");

    if (inv.isUsable) {
        const inviteUrl = window.location.origin + "/register?token=" + encodeURIComponent(inv.token);
        const copyBtn = createEl("button", "btn btn-secondary admin-btn-sm", "📋 Copy");
        copyBtn.type = "button";
        copyBtn.title = "Copy registration link";
        copyBtn.setAttribute("data-copy-text", inviteUrl);
        copyBtn.setAttribute("data-copied-text", "Copied!");
        actionsWrap.appendChild(copyBtn);
    }

    const deleteBtn = createEl("button", "btn-text admin-btn-delete-text", "🗑️ Delete");
    deleteBtn.type = "button";
    deleteBtn.title = "Delete this invite";
    deleteBtn.dataset.action = "delete-invite";
    deleteBtn.dataset.inviteId = String(inv.id);
    actionsWrap.appendChild(deleteBtn);

    actionsTd.appendChild(actionsWrap);
    tr.appendChild(actionsTd);
    return tr;
}

function renderInviteGeneratedAlert(alertContainer, inviteUrl) {
    alertContainer.textContent = "";

    const box = createEl("div", "alert alert-success admin-alert-box");
    box.appendChild(createEl("p", "admin-alert-box-title", "✉️ Link generated & copied to clipboard!"));

    const body = document.createElement("div");
    body.appendChild(createEl("label", "admin-field-label", "Share this unique registration link with your invited guest:"));

    const row = createEl("div", "admin-input-row");
    const input = createEl("input", "admin-input-copyable");
    input.type = "text";
    input.value = inviteUrl;
    input.readOnly = true;

    const copyBtn = createEl("button", "btn btn-primary admin-copy-btn", "📋 Copy Link");
    copyBtn.type = "button";
    copyBtn.setAttribute("data-copy-text", inviteUrl);
    copyBtn.setAttribute("data-copied-text", "Copied!");

    row.appendChild(input);
    row.appendChild(copyBtn);
    body.appendChild(row);
    body.appendChild(createEl("small", "admin-hint-text", "⏳ This invite link expires in 7 days and becomes invalid once an account is registered."));

    box.appendChild(body);
    alertContainer.appendChild(box);
    alertContainer.classList.remove("hidden");
}

// -----------------------------------------------------------------
// 3. Invite AJAX Delete & Dashboard Live Polling
// -----------------------------------------------------------------
function syncSectionVisibility(wrapperId, emptyNoticeId, hasItems) {
    const wrapper = document.getElementById(wrapperId);
    const emptyNotice = document.getElementById(emptyNoticeId);
    if (wrapper) {
        wrapper.classList.toggle("hidden", !hasItems);
    }
    if (emptyNotice) {
        emptyNotice.classList.toggle("hidden", hasItems);
    }
}

async function deleteInviteAjax(inviteId, btn) {
    if (!window.confirm("Are you sure you want to delete this invite?")) {
        return;
    }
    try {
        btn.disabled = true;
        const res = await fetch("/admin/invites/" + encodeURIComponent(inviteId) + "/delete", {
            method: "POST",
            headers: { "Accept": "application/json" }
        });
        if (res.redirected) {
            window.location.href = res.url;
            return;
        }
        if (res.ok) {
            const tr = document.getElementById("invite-row-" + inviteId) || btn.closest("tr");
            if (tr) {
                tr.classList.add("admin-row-removing");
                setTimeout(() => {
                    tr.remove();
                    const tbody = document.getElementById("invites-table-body");
                    const remainingRows = tbody ? tbody.querySelectorAll("tr").length : 0;
                    syncSectionVisibility("invites-table-wrapper", "invites-empty-notice", remainingRows > 0);

                    const totalEl = document.getElementById("stat-total-invites");
                    if (totalEl) {
                        const count = parseInt(totalEl.textContent, 10);
                        if (!Number.isNaN(count) && count > 0) {
                            totalEl.textContent = String(count - 1);
                        }
                    }
                }, 250);
            }
        } else {
            window.alert("Could not delete invite.");
            btn.disabled = false;
        }
    } catch (err) {
        console.error("Failed to delete invite:", err);
        btn.disabled = false;
    }
}

function updateStatText(id, value) {
    const el = document.getElementById(id);
    if (el && typeof value === "number") {
        el.textContent = String(value);
    }
}

async function refreshAdminDashboard() {
    try {
        const res = await fetch("/admin/api/dashboard", {
            headers: { "Accept": "application/json" }
        });
        if (res.redirected) {
            window.location.href = res.url;
            return;
        }
        if (!res.ok) {
            return;
        }
        const data = await res.json();
        if (!data.success) {
            return;
        }

        // 1. Top metric counters + navbar online counter
        updateStatText("stat-total-users", data.totalUsers);
        updateStatText("stat-online-count", data.onlineCount);
        updateStatText("stat-online-users", data.onlineUsersCount);
        updateStatText("stat-active-guests", data.activeGuestsCount);
        updateStatText("stat-rate-limited", data.rateLimitedCount);
        updateStatText("stat-total-invites", data.totalInvites);

        const headerOnlineEl = document.getElementById("online-count-text");
        if (headerOnlineEl && typeof data.onlineCount === "number") {
            headerOnlineEl.textContent = data.onlineCount + " online";
        }

        // 2. Community Members online/suspended badges & last active timestamps
        if (Array.isArray(data.users)) {
            for (const user of data.users) {
                const statusCell = document.getElementById("user-status-" + user.id);
                if (statusCell) {
                    renderUserStatusBadge(statusCell, user);
                }
                const lastOnlineCell = document.getElementById("user-lastonline-" + user.id);
                if (lastOnlineCell && user.lastOnline) {
                    lastOnlineCell.textContent = user.lastOnline;
                }
            }
        }

        // 3. Active Guest Visitors table
        const guestsBadge = document.getElementById("active-guests-badge");
        if (guestsBadge && typeof data.activeGuestsCount === "number") {
            guestsBadge.textContent = data.activeGuestsCount + " Online (Last 3 Mins)";
        }
        if (Array.isArray(data.guests)) {
            syncSectionVisibility("guests-table-wrapper", "guests-empty-notice", data.guests.length > 0);
            const guestsTbody = document.getElementById("guests-table-body");
            if (guestsTbody) {
                guestsTbody.textContent = "";
                for (const guest of data.guests) {
                    guestsTbody.appendChild(buildGuestRow(guest));
                }
            }
        }

        // 4. Live Traffic & Request Logs table
        const logsBadge = document.getElementById("log-count-badge");
        if (logsBadge && Array.isArray(data.logs)) {
            logsBadge.textContent = "Latest " + data.logs.length + " Requests";
        }
        const logsTbody = document.getElementById("logs-table-body");
        if (logsTbody && Array.isArray(data.logs)) {
            logsTbody.textContent = "";
            if (data.logs.length === 0) {
                const emptyTr = document.createElement("tr");
                const emptyTd = createEl(
                    "td",
                    "admin-empty-message text-muted",
                    "No requests recorded in memory yet. Navigate around the site to populate live logs!"
                );
                emptyTd.colSpan = 7;
                emptyTr.appendChild(emptyTd);
                logsTbody.appendChild(emptyTr);
            } else {
                for (const log of data.logs) {
                    logsTbody.appendChild(buildLogRow(log));
                }
            }
        }

        // 5. Account Invitations table
        if (Array.isArray(data.invites)) {
            syncSectionVisibility("invites-table-wrapper", "invites-empty-notice", data.invites.length > 0);
            const invitesTbody = document.getElementById("invites-table-body");
            if (invitesTbody) {
                invitesTbody.textContent = "";
                for (const inv of data.invites) {
                    invitesTbody.appendChild(buildInviteRow(inv));
                }
            }
        }
    } catch (err) {
        console.error("Error refreshing admin dashboard:", err);
    }
}

// -----------------------------------------------------------------
// 4. Dashboard Initialization & Event Delegation
// -----------------------------------------------------------------
function initAdminDashboard() {
    const modalBackdrop = document.getElementById("editUserModalBackdrop");
    if (modalBackdrop) {
        modalBackdrop.addEventListener("click", (e) => {
            if (e.target === modalBackdrop) {
                closeEditUserModal();
            }
        });
    }

    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
            closeEditUserModal();
        }
    });

    // Submit new invites via fetch() so the page doesn't reload or jump
    const inviteForm = document.getElementById("createInviteForm");
    if (inviteForm) {
        inviteForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            const input = document.getElementById("inviteNameInput");
            const submitBtn = document.getElementById("generateInviteBtn");
            const nameVal = input ? input.value : "";

            try {
                if (submitBtn) {
                    submitBtn.disabled = true;
                    submitBtn.textContent = "⏳ Generating...";
                }

                const res = await fetch("/admin/invites", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Accept": "application/json"
                    },
                    body: JSON.stringify({ name: nameVal })
                });

                if (res.redirected) {
                    window.location.href = res.url;
                    return;
                }
                if (!res.ok) {
                    throw new Error("Server returned " + res.status);
                }
                const data = await res.json();
                if (!data.success) {
                    throw new Error(data.error || "Failed to generate invite");
                }

                if (data.inviteUrl && window.copyTextToClipboard) {
                    window.copyTextToClipboard(data.inviteUrl);
                }

                const alertBox = document.getElementById("invite-ajax-alert");
                if (alertBox && data.inviteUrl) {
                    renderInviteGeneratedAlert(alertBox, data.inviteUrl);
                }

                if (input) {
                    input.value = "";
                }

                const totalEl = document.getElementById("stat-total-invites");
                if (totalEl) {
                    const count = parseInt(totalEl.textContent, 10);
                    if (!Number.isNaN(count)) {
                        totalEl.textContent = String(count + 1);
                    }
                }

                syncSectionVisibility("invites-table-wrapper", "invites-empty-notice", true);

                const tbody = document.getElementById("invites-table-body");
                if (tbody && data.invite) {
                    const tr = buildInviteRow(data.invite);
                    tr.classList.add("admin-row-highlight");
                    tbody.prepend(tr);
                    setTimeout(() => {
                        tr.classList.remove("admin-row-highlight");
                    }, 2000);
                }
            } catch (err) {
                console.error("Invite generation error:", err);
                window.alert("Failed to generate invite link. Please try again.");
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = "➕ Generate Invite Link";
                }
            }
        });
    }

    // Delegated button actions inside the Admin Dashboard
    document.addEventListener("click", (e) => {
        const actionBtn = e.target.closest("[data-action]");
        if (!actionBtn) {
            return;
        }

        switch (actionBtn.dataset.action) {
            case "open-edit-user":
                openEditUserModal(
                    actionBtn.dataset.userId,
                    actionBtn.dataset.username,
                    actionBtn.dataset.firstName,
                    actionBtn.dataset.lastName
                );
                break;
            case "close-modal":
                closeEditUserModal();
                break;
            case "refresh-logs":
                refreshAdminDashboard();
                break;
            case "delete-invite":
                deleteInviteAjax(actionBtn.dataset.inviteId, actionBtn);
                break;
        }
    });

    // Poll every 10 seconds only while the browser tab is visible
    setInterval(() => {
        if (!document.hidden) {
            refreshAdminDashboard();
        }
    }, 10000);

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
            refreshAdminDashboard();
        }
    });
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAdminDashboard);
} else {
    initAdminDashboard();
}
