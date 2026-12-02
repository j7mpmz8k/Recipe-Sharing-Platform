// middleware/upload.js
// Validates, resizes, and converts uploaded recipe photos to WebP using Multer and Sharp.

import multer from "multer";
import sharp from "sharp";
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Keep Sharp memory usage predictable inside the 512 MB production container
sharp.cache(false);
sharp.concurrency(1);

export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "..", "uploads");
export const MAX_IMAGES_PER_RECIPE = 5;
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const MAX_ANIMATED_FRAMES = 150;
const MAX_INPUT_PIXELS = 40_000_000;

const ALLOWED_MIME_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif"
]);

const multerInstance = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_FILE_SIZE_BYTES,
        files: MAX_IMAGES_PER_RECIPE
    },
    fileFilter: (req, file, cb) => {
        if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error("Only JPEG, PNG, WebP, and GIF images are allowed."));
        }
    }
});

export function recipePhotosUpload(req, res, next) {
    multerInstance.array("photos", MAX_IMAGES_PER_RECIPE)(req, res, (err) => {
        if (err) {
            if (err instanceof multer.MulterError) {
                if (err.code === "LIMIT_FILE_SIZE") {
                    req.uploadError = "Each photo must be 10 MB or smaller.";
                } else if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
                    req.uploadError = `You can upload up to ${MAX_IMAGES_PER_RECIPE} photos per recipe.`;
                } else {
                    req.uploadError = "Photo upload failed. Please try again.";
                }
            } else {
                req.uploadError = err.message || "Invalid photo file.";
            }
        }
        next();
    });
}

export async function ensureUploadDir() {
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
}

// Processes uploaded photos sequentially so container RAM stays flat.
// Animated GIFs/WebPs stay animated at full view with a static 16:10 card thumbnail.
export async function processAndSaveImages(files) {
    if (!files || files.length === 0) {
        return [];
    }
    await ensureUploadDir();

    const saved = [];
    try {
        for (const file of files) {
            const meta = await sharp(file.buffer, {
                animated: true,
                limitInputPixels: MAX_INPUT_PIXELS
            }).metadata();

            const isAnimated = (meta.pages || 1) > 1;
            if (isAnimated && meta.pages > MAX_ANIMATED_FRAMES) {
                throw new Error(`Animated images must have ${MAX_ANIMATED_FRAMES} frames or fewer.`);
            }

            const baseName = crypto.randomUUID();
            const filename = `${baseName}.webp`;
            const thumbFilename = `${baseName}-thumb.webp`;
            const fullPath = path.join(UPLOAD_DIR, filename);
            const thumbPath = path.join(UPLOAD_DIR, thumbFilename);

            if (isAnimated) {
                await sharp(file.buffer, {
                    animated: true,
                    limitInputPixels: MAX_INPUT_PIXELS
                })
                    .resize({ width: 640, withoutEnlargement: true })
                    .webp({ quality: 75, effort: 3 })
                    .toFile(fullPath);
            } else {
                await sharp(file.buffer, { limitInputPixels: MAX_INPUT_PIXELS })
                    .rotate()
                    .resize({ width: 1200, withoutEnlargement: true })
                    .webp({ quality: 80 })
                    .toFile(fullPath);
            }

            await sharp(file.buffer, {
                animated: false,
                limitInputPixels: MAX_INPUT_PIXELS
            })
                .rotate()
                .resize({ width: 480, height: 300, fit: "cover", position: "centre" })
                .webp({ quality: 75 })
                .toFile(thumbPath);

            saved.push({ filename: filename, thumbFilename: thumbFilename });
        }
        return saved;
    } catch (err) {
        await deleteImageFiles(saved);
        throw err;
    }
}

export async function deleteImageFiles(images) {
    if (!images || images.length === 0) {
        return;
    }
    for (const img of images) {
        const candidates = [img.filename, img.thumbFilename || img.thumb_filename];
        for (const name of candidates) {
            if (name) {
                const safeName = path.basename(name);
                try {
                    await fs.unlink(path.join(UPLOAD_DIR, safeName));
                } catch (err) {
                    if (err.code !== "ENOENT") {
                        console.error(`Failed to delete image file ${safeName}:`, err);
                    }
                }
            }
        }
    }
}
