// server.js
// Express application entry point: configures security, session & activity middleware,
// Handlebars templates (with partials), static asset serving, and route controllers.

import express from "express";
import cookieParser from "cookie-parser";
import { engine } from "express-handlebars";
import path from "path";
import { fileURLToPath } from "url";
import { loggingMiddleware } from "./middleware/logging.js";
import { loadSession } from "./middleware/auth.js";
import { loadFeaturedRecipes } from "./middleware/content.js";
import { notFoundHandler, errorHandler } from "./middleware/errorHandler.js";
import { securityHeaders, verifySameOrigin } from "./middleware/security.js";
import { generalLimiter } from "./middleware/rateLimiter.js";
import { trackActivity, getOnlineCount } from "./middleware/activity.js";
import { UPLOAD_DIR, ensureUploadDir } from "./middleware/upload.js";
import usersRouter from "./controllers/users.js";
import { recipesRouter, userRecipesRouter } from "./controllers/recipes.js";
import favRouter from "./controllers/favorites.js";
import adminRouter from "./controllers/admin.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();

// Trust the single Nginx reverse proxy hop for real client IPs and secure HTTPS cookies
app.set("trust proxy", 1);

// Ensure local ./uploads directory exists on startup
ensureUploadDir().catch((err) => {
    console.error("Failed to initialize uploads directory:", err);
});

// Global security, static file, and request parsing middleware
app.use(securityHeaders);
app.use(express.static(path.join(__dirname, "public"), { maxAge: "7d" }));
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "365d", immutable: true }));
app.use(generalLimiter);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(verifySameOrigin);
app.use(loadSession);
app.use(loggingMiddleware);
app.use(trackActivity);

// Handlebars view engine & template comparison helpers
app.engine("hbs", engine({
    extname: ".hbs",
    partialsDir: path.join(__dirname, "views", "partials"),
    helpers: {
        eq: (a, b) => a === b,
        gt: (a, b) => a > b
    }
}));
app.set("view engine", "hbs");
app.set("views", path.join(__dirname, "views"));

// Application routers
app.use("/", usersRouter);
app.use("/admin", adminRouter);
app.use("/", userRecipesRouter);
app.use("/recipes", recipesRouter);
app.use("/", favRouter);

app.get("/health", (req, res) => {
    res.status(200).send("OK");
});

app.get("/api/online-count", (req, res) => {
    res.json({ count: getOnlineCount() });
});

app.get("/", loadFeaturedRecipes, (req, res) => {
    res.render("home");
});

// 404 & global error handlers
app.use(notFoundHandler);
app.use(errorHandler);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
