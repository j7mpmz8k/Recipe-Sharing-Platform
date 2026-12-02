// public/js/app.js
// Global browser script loaded on every page via views/layouts/main.hbs.
// Handles:
//   1. Shared clipboard copy & button feedback helpers
//   2. Live online visitor counter (paused in background tabs & skipped on /admin)
//   3. Top-right user account dropdown menu
//   4. Screen Wake Lock while reading a recipe so mobile screens stay on
//   5. Recipe photo upload previews, size/count validation, and detail gallery lightbox
//   6. Page-wide click, form-submit, and select-change event delegation

// -----------------------------------------------------------------
// 1. Shared Clipboard & Button Feedback Helpers
// -----------------------------------------------------------------

// Copies plain text to the user's clipboard using the modern Clipboard API,
// falling back to a hidden textarea if running over plain HTTP on a LAN.
function copyTextToClipboard(text, onSuccess) {
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(() => {
            if (onSuccess) {
                onSuccess();
            }
        }).catch(() => {
            fallbackCopyText(text, onSuccess);
        });
    } else {
        fallbackCopyText(text, onSuccess);
    }
}

function fallbackCopyText(text, onSuccess) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    try {
        document.execCommand("copy");
        if (onSuccess) {
            onSuccess();
        }
    } catch {
        window.prompt("Copy this link:", text);
    }
    document.body.removeChild(textarea);
}

// Temporarily swaps a button's text label (e.g. "✓ Copied!") for 2 seconds.
// Stores the original label in data-original-label so rapid clicks never lose it.
function flashButtonLabel(btn, tempLabel, highlightSuccess) {
    if (!btn.dataset.originalLabel) {
        btn.dataset.originalLabel = btn.textContent;
    }
    if (btn._labelResetTimer) {
        clearTimeout(btn._labelResetTimer);
    }
    btn.textContent = tempLabel;
    if (highlightSuccess) {
        btn.classList.add("copy-success-text");
    }
    btn._labelResetTimer = setTimeout(() => {
        btn.textContent = btn.dataset.originalLabel;
        btn.classList.remove("copy-success-text");
        btn._labelResetTimer = null;
    }, 2000);
}

// Builds and displays a small floating "✓ Shareable link copied!" bubble above a button.
function showCopyTooltip(btn, message) {
    const existing = document.querySelector(".copy-tooltip");
    if (existing) {
        existing.remove();
    }

    const tooltip = document.createElement("div");
    tooltip.className = "copy-tooltip";

    const checkIcon = document.createElement("span");
    checkIcon.className = "copy-tooltip-check";
    checkIcon.textContent = "✓";

    const labelSpan = document.createElement("span");
    labelSpan.textContent = message;

    tooltip.appendChild(checkIcon);
    tooltip.appendChild(labelSpan);
    document.body.appendChild(tooltip);

    const rect = btn.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();

    let top = rect.top - tooltipRect.height - 8;
    let flipped = false;
    if (top < 10) {
        top = rect.bottom + 8;
        flipped = true;
    }

    let left = rect.left + (rect.width / 2);
    const padding = 12;
    const halfWidth = tooltipRect.width / 2;
    if (left - halfWidth < padding) {
        left = padding + halfWidth;
    } else if (left + halfWidth > window.innerWidth - padding) {
        left = window.innerWidth - padding - halfWidth;
    }

    tooltip.style.top = Math.round(top) + "px";
    tooltip.style.left = Math.round(left) + "px";
    if (flipped) {
        tooltip.classList.add("flipped");
    }

    // Force browser layout calculation before starting the CSS fade-in transition
    void tooltip.offsetHeight;
    tooltip.classList.add("show");

    setTimeout(() => {
        tooltip.classList.remove("show");
        tooltip.classList.add("fade-out");
        setTimeout(() => {
            tooltip.remove();
        }, 220);
    }, 1800);
}

// Copies a formatted recipe recommendation + link and shows visual confirmation.
function copyRecipeShare(btn) {
    const title = btn.getAttribute("data-title") || "";
    const author = btn.getAttribute("data-author") || "";
    const relativePath = btn.getAttribute("data-url");
    let shareUrl = window.location.origin + window.location.pathname;
    if (relativePath) {
        shareUrl = window.location.origin + relativePath;
    }
    const shareText = `Check out "${title}" by ${author}\n${shareUrl}`;

    copyTextToClipboard(shareText, () => {
        const isCompactCardBtn = btn.classList.contains("share-card-btn");
        const tempLabel = isCompactCardBtn ? "✓" : "✓ Copied!";
        flashButtonLabel(btn, tempLabel, true);
        showCopyTooltip(btn, "Shareable link copied!");
    });
}

// Expose clipboard helper for the Admin Dashboard script (/js/admin-dashboard.js)
window.copyTextToClipboard = copyTextToClipboard;

// -----------------------------------------------------------------
// 2. Live Online Counter (Polls every 10s while tab is visible)
// -----------------------------------------------------------------
function initOnlineCounter() {
    const onlineCountEl = document.getElementById("online-count-text");
    // Skip on /admin because admin-dashboard.js already polls and updates this badge
    if (!onlineCountEl || document.querySelector(".admin-container")) {
        return;
    }

    async function fetchOnlineCount() {
        if (document.hidden) {
            return;
        }
        try {
            const res = await fetch("/api/online-count");
            if (res.ok) {
                const data = await res.json();
                if (typeof data.count === "number") {
                    onlineCountEl.textContent = data.count + " online";
                }
            }
        } catch {
            // Silently ignore transient network hiccups during background polling
        }
    }

    setInterval(fetchOnlineCount, 10000);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
            fetchOnlineCount();
        }
    });
}

// -----------------------------------------------------------------
// 3. Top-Right User Account Dropdown Menu
// -----------------------------------------------------------------
function initUserDropdown() {
    const userMenuBtn = document.getElementById("userMenuBtn");
    const userDropdownMenu = document.getElementById("userDropdownMenu");
    if (!userMenuBtn || !userDropdownMenu) {
        return;
    }

    function closeMenu() {
        userDropdownMenu.classList.remove("show");
        userMenuBtn.setAttribute("aria-expanded", "false");
    }

    userMenuBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = userDropdownMenu.classList.toggle("show");
        userMenuBtn.setAttribute("aria-expanded", String(isOpen));
    });

    document.addEventListener("click", (e) => {
        if (!userDropdownMenu.contains(e.target) && !userMenuBtn.contains(e.target)) {
            closeMenu();
        }
    });

    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
            closeMenu();
        }
    });
}

// -----------------------------------------------------------------
// 4. Screen Wake Lock (Keeps screen awake while cooking a recipe)
// -----------------------------------------------------------------
function initRecipeWakeLock() {
    if (!document.querySelector(".recipe-detail-container") || !("wakeLock" in navigator)) {
        return;
    }

    async function acquireWakeLock() {
        try {
            await navigator.wakeLock.request("screen");
        } catch {
            // Browsers may reject wake lock on low battery or system power-saver mode
        }
    }

    acquireWakeLock();
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            acquireWakeLock();
        }
    });
}

// -----------------------------------------------------------------
// 5. Recipe Photo Upload Preview, Validation & Detail Lightbox
// -----------------------------------------------------------------
function initPhotoUploadPreview() {
    const photoInput = document.querySelector("[data-photo-input]");
    const previewGrid = document.getElementById("photoPreviewGrid");
    const feedbackEl = document.getElementById("photoUploadFeedback");
    if (!photoInput || !previewGrid) {
        return;
    }

    const parentForm = photoInput.closest("form");
    const primarySubmitBtn = parentForm ? parentForm.querySelector("button.btn-primary[type='submit']") : null;
    let previewObjectUrls = [];
    let hasValidationError = false;

    function clearPreviewUrls() {
        for (const url of previewObjectUrls) {
            URL.revokeObjectURL(url);
        }
        previewObjectUrls = [];
    }

    function getRemainingExistingCount() {
        const totalExisting = parseInt(photoInput.dataset.existingCount || "0", 10) || 0;
        const removedCount = document.querySelectorAll("[data-remove-photo-toggle]:checked").length;
        return Math.max(0, totalExisting - removedCount);
    }

    function renderPhotoPreviews() {
        clearPreviewUrls();
        previewGrid.textContent = "";

        const files = Array.from(photoInput.files || []);
        const maxFiles = parseInt(photoInput.dataset.maxFiles || "5", 10) || 5;
        const maxBytes = 10 * 1024 * 1024;
        const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
        const remainingExisting = getRemainingExistingCount();
        const availableSlots = Math.max(0, maxFiles - remainingExisting);

        const warnings = [];
        if (files.length > availableSlots) {
            warnings.push(`You selected ${files.length} photo(s), but only ${availableSlots} slot(s) remain (max ${maxFiles} per recipe).`);
        }

        for (const file of files) {
            if (!allowedTypes.has(file.type)) {
                warnings.push(`"${file.name}" is not a supported image type (JPEG, PNG, WebP, or GIF).`);
            } else if (file.size > maxBytes) {
                warnings.push(`"${file.name}" exceeds the 10 MB limit.`);
            }

            const item = document.createElement("div");
            item.className = "photo-preview-item";

            if (allowedTypes.has(file.type)) {
                const url = URL.createObjectURL(file);
                previewObjectUrls.push(url);
                const img = document.createElement("img");
                img.src = url;
                img.alt = file.name;
                item.appendChild(img);
            }

            const meta = document.createElement("div");
            meta.className = "photo-preview-meta";
            const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
            meta.textContent = `${file.name} (${sizeMb} MB)`;
            item.appendChild(meta);

            previewGrid.appendChild(item);
        }

        hasValidationError = warnings.length > 0;
        if (primarySubmitBtn) {
            primarySubmitBtn.disabled = hasValidationError;
        }

        if (feedbackEl) {
            if (hasValidationError) {
                feedbackEl.textContent = warnings.join(" ");
                feedbackEl.classList.remove("hidden");
            } else {
                feedbackEl.textContent = "";
                feedbackEl.classList.add("hidden");
            }
        }
    }

    photoInput.addEventListener("change", renderPhotoPreviews);

    const removeToggles = document.querySelectorAll("[data-remove-photo-toggle]");
    for (const cb of removeToggles) {
        cb.addEventListener("change", () => {
            const card = cb.closest(".existing-photo-card");
            if (card) {
                card.classList.toggle("is-marked-remove", cb.checked);
            }
            renderPhotoPreviews();
        });
    }

    if (parentForm) {
        parentForm.addEventListener("submit", (e) => {
            // Allow the separate Delete Recipe form button on edit.hbs to submit freely
            if (e.submitter && e.submitter.getAttribute("form") === "delete-form") {
                return;
            }
            if (hasValidationError) {
                e.preventDefault();
                if (feedbackEl) {
                    feedbackEl.scrollIntoView({ behavior: "smooth", block: "center" });
                }
            }
        });
    }
}

function initRecipeGallery() {
    const heroImg = document.getElementById("recipeHeroImg");
    if (!heroImg) {
        return;
    }

    const thumbBtns = document.querySelectorAll(".recipe-gallery-thumb-btn");
    for (const btn of thumbBtns) {
        btn.addEventListener("click", () => {
            const nextSrc = btn.getAttribute("data-full-src");
            if (nextSrc) {
                heroImg.src = nextSrc;
                for (const otherBtn of thumbBtns) {
                    otherBtn.classList.remove("active");
                }
                btn.classList.add("active");
            }
        });
    }

    heroImg.addEventListener("click", () => {
        const existing = document.querySelector(".photo-lightbox");
        if (existing) {
            existing.remove();
        }

        const overlay = document.createElement("div");
        overlay.className = "photo-lightbox";
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");

        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "photo-lightbox-close";
        closeBtn.setAttribute("aria-label", "Close photo");
        closeBtn.textContent = "✕";

        const fullImg = document.createElement("img");
        fullImg.src = heroImg.src;
        fullImg.alt = heroImg.alt || "Recipe photo";

        overlay.appendChild(closeBtn);
        overlay.appendChild(fullImg);
        document.body.appendChild(overlay);

        function closeLightbox() {
            overlay.remove();
            document.removeEventListener("keydown", onKeyDown);
        }

        function onKeyDown(ev) {
            if (ev.key === "Escape") {
                closeLightbox();
            }
        }

        overlay.addEventListener("click", (ev) => {
            if (ev.target === overlay || ev.target === closeBtn) {
                closeLightbox();
            }
        });
        document.addEventListener("keydown", onKeyDown);
    });
}

// -----------------------------------------------------------------
// 6. Global Event Delegation (Clicks, Form Confirmations & Selects)
// -----------------------------------------------------------------
function initGlobalDelegation() {
    document.addEventListener("click", async (e) => {
        // --- A. Recipe Favorite Heart Toggle ---
        const favBtn = e.target.closest(".favorite-btn");
        if (favBtn) {
            const recipeId = favBtn.dataset.recipeId;
            if (!recipeId || favBtn.disabled) {
                return;
            }
            try {
                favBtn.disabled = true;
                const res = await fetch(`/recipes/${encodeURIComponent(recipeId)}/favorite`, {
                    method: "POST",
                    headers: { "Accept": "application/json" }
                });
                if (res.redirected) {
                    window.location.href = res.url;
                    return;
                }
                if (res.ok) {
                    const data = await res.json();
                    favBtn.classList.toggle("favorited", Boolean(data.isFavorite));
                    favBtn.title = data.isFavorite ? "Unfavorite this recipe" : "Favorite this recipe";

                    const btnIcon = favBtn.querySelector(".heart-icon");
                    if (btnIcon) {
                        btnIcon.textContent = data.isFavorite ? "❤️" : "🤍";
                    }

                    const btnText = favBtn.querySelector(".favorite-text");
                    if (btnText) {
                        btnText.textContent = data.isFavorite ? "Favorited" : "Favorite";
                    }

                    const countSpan = favBtn.querySelector(".favorite-count");
                    if (countSpan && data.favoriteCount !== undefined) {
                        countSpan.textContent = String(data.favoriteCount);
                    }
                }
            } catch (err) {
                console.error("Error toggling favorite:", err);
            } finally {
                favBtn.disabled = false;
            }
            return;
        }

        // --- B. Recipe Share Link Button or Animated Finger Hint ---
        const finger = e.target.closest(".copy-hint-finger");
        if (finger) {
            let shareBtn = finger.previousElementSibling;
            if (!shareBtn) {
                const wrapper = finger.closest(".recipe-copy-wrapper");
                if (wrapper) {
                    shareBtn = wrapper.querySelector(".share-card-btn, [data-action='copy-share']");
                }
            }
            if (shareBtn) {
                copyRecipeShare(shareBtn);
            }
            return;
        }

        const shareBtn = e.target.closest(".share-card-btn, [data-action='copy-share']");
        if (shareBtn) {
            copyRecipeShare(shareBtn);
            return;
        }

        // --- C. Admin "Feature on Home" Toggle on Recipe Detail Page ---
        const adminFeatureBtn = e.target.closest("#adminFeatureBtn");
        if (adminFeatureBtn) {
            const recipeId = adminFeatureBtn.getAttribute("data-recipe-id");
            if (!recipeId || adminFeatureBtn.disabled) {
                return;
            }
            try {
                adminFeatureBtn.disabled = true;
                const res = await fetch(`/recipes/${encodeURIComponent(recipeId)}/feature`, {
                    method: "POST",
                    headers: { "Accept": "application/json" }
                });
                if (res.redirected) {
                    window.location.href = res.url;
                    return;
                }
                if (res.ok) {
                    const data = await res.json();
                    const textSpan = adminFeatureBtn.querySelector("#adminFeatureText") || adminFeatureBtn;
                    if (data.isFeatured) {
                        textSpan.textContent = "★ Featured on Home";
                        adminFeatureBtn.classList.add("is-featured");
                    } else {
                        textSpan.textContent = "☆ Feature on Home";
                        adminFeatureBtn.classList.remove("is-featured");
                    }
                }
            } catch (err) {
                console.error("Error toggling feature:", err);
            } finally {
                adminFeatureBtn.disabled = false;
            }
            return;
        }

        // --- D. Generic Copy-to-Clipboard Button (data-copy-text or data-copy-target) ---
        const copyTrigger = e.target.closest("[data-copy-text], [data-copy-target]");
        if (copyTrigger) {
            let textToCopy = copyTrigger.getAttribute("data-copy-text");
            const targetId = copyTrigger.getAttribute("data-copy-target");
            if (!textToCopy && targetId) {
                const targetEl = document.getElementById(targetId);
                if (targetEl) {
                    textToCopy = targetEl.value || targetEl.textContent;
                }
            }

            if (textToCopy) {
                const successMsg = copyTrigger.getAttribute("data-copied-text") || "✓ Copied!";
                copyTextToClipboard(textToCopy, () => {
                    flashButtonLabel(copyTrigger, successMsg, false);
                });
            }
            return;
        }

        // --- E. Confirmation Prompt Before Destructive Button/Link Clicks (data-confirm) ---
        const confirmEl = e.target.closest("[data-confirm]");
        if (confirmEl && confirmEl.tagName !== "FORM") {
            const msg = confirmEl.getAttribute("data-confirm");
            if (msg && !window.confirm(msg)) {
                e.preventDefault();
                e.stopPropagation();
            }
        }
    });

    // --- F. Confirmation Prompt Before Destructive Form Submissions (data-confirm) ---
    document.addEventListener("submit", (e) => {
        const msg = e.target.getAttribute("data-confirm");
        if (msg && !window.confirm(msg)) {
            e.preventDefault();
        }
    });

    // --- G. Auto-Submit Filter Dropdowns When Changed (data-auto-submit) ---
    document.addEventListener("change", (e) => {
        if (e.target.matches("[data-auto-submit]") && e.target.form) {
            e.target.form.submit();
        }
    });
}

// -----------------------------------------------------------------
// 7. Entry Point (Runs once HTML parsing completes via `defer`)
// -----------------------------------------------------------------
function initApp() {
    initOnlineCounter();
    initUserDropdown();
    initRecipeWakeLock();
    initPhotoUploadPreview();
    initRecipeGallery();
    initGlobalDelegation();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
} else {
    initApp();
}
