import query from "../db/connection.js";
import { MAX_IMAGES_PER_RECIPE } from "../middleware/upload.js";

function formatImageRow(row) {
    return {
        id: row.id,
        recipeId: row.recipe_id,
        filename: row.filename,
        thumbFilename: row.thumb_filename,
        url: `/uploads/${row.filename}`,
        thumbUrl: `/uploads/${row.thumb_filename}`,
        isCover: Boolean(row.is_cover),
        sortOrder: row.sort_order
    };
}

export async function getRecipeImages(recipeId) {
    const rows = await query(`
        SELECT id, recipe_id, filename, thumb_filename, is_cover, sort_order
        FROM recipe_images
        WHERE recipe_id = $1
        ORDER BY is_cover DESC, sort_order ASC, id ASC;
    `, [recipeId]);
    return rows.map(formatImageRow);
}

export async function getUserRecipeImages(userId) {
    const rows = await query(`
        SELECT ri.id, ri.recipe_id, ri.filename, ri.thumb_filename, ri.is_cover, ri.sort_order
        FROM recipe_images ri
        JOIN recipes r ON ri.recipe_id = r.id
        WHERE r.user_id = $1;
    `, [userId]);
    return rows.map(formatImageRow);
}

export async function addRecipeImages(recipeId, savedImages = [], makeFirstCover = false) {
    if (!savedImages || savedImages.length === 0) return [];
    const existing = await query(
        `SELECT COALESCE(MAX(sort_order), -1) AS max_order, COUNT(*)::int AS total FROM recipe_images WHERE recipe_id = $1;`,
        [recipeId]
    );
    let nextOrder = Number(existing[0].max_order) + 1;
    const shouldSetFirstCover = makeFirstCover || Number(existing[0].total) === 0;

    const inserted = [];
    for (let i = 0; i < savedImages.length; i++) {
        const img = savedImages[i];
        const isCover = shouldSetFirstCover && i === 0;
        const rows = await query(`
            INSERT INTO recipe_images (recipe_id, filename, thumb_filename, is_cover, sort_order)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING id, recipe_id, filename, thumb_filename, is_cover, sort_order;
        `, [recipeId, img.filename, img.thumbFilename, isCover, nextOrder]);
        inserted.push(formatImageRow(rows[0]));
        nextOrder++;
    }
    return inserted;
}

export async function deleteRecipeImagesByIds(recipeId, imageIds = []) {
    if (!imageIds || imageIds.length === 0) return [];
    const rows = await query(`
        DELETE FROM recipe_images
        WHERE recipe_id = $1 AND id = ANY($2::int[])
        RETURNING id, recipe_id, filename, thumb_filename, is_cover, sort_order;
    `, [recipeId, imageIds]);
    return rows.map(formatImageRow);
}

export async function setCoverImage(recipeId, imageId) {
    const check = await query(
        `SELECT id FROM recipe_images WHERE recipe_id = $1 AND id = $2;`,
        [recipeId, imageId]
    );
    if (check.length === 0) return;
    await query(`UPDATE recipe_images SET is_cover = FALSE WHERE recipe_id = $1;`, [recipeId]);
    await query(`UPDATE recipe_images SET is_cover = TRUE WHERE recipe_id = $1 AND id = $2;`, [recipeId, imageId]);
}

export async function ensureCoverImage(recipeId) {
    const rows = await query(`
        SELECT id, is_cover
        FROM recipe_images
        WHERE recipe_id = $1
        ORDER BY is_cover DESC, sort_order ASC, id ASC;
    `, [recipeId]);
    if (rows.length > 0 && !rows[0].is_cover) {
        await query(`UPDATE recipe_images SET is_cover = TRUE WHERE id = $1;`, [rows[0].id]);
    }
}

export async function createRecipe(title = "", description = "", ingredients = "", instructions = "", prepTime = 0, cookTime = 0, servings = 0, userId = 0, username = "", category = "Other") {
    const cleanCat = (category || "Other").trim();
    const r = (await query(`
        INSERT INTO recipes (title, description, ingredients, instructions, prep_time, cook_time, servings, user_id, category)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id;
        `, [title, description, ingredients, instructions, prepTime || 0, cookTime || 0, servings || 0, userId, cleanCat]))[0];
    return r.id;
}

export async function getAllRecipes(userId = 0, querySearch = "", categoryFilter = "") {
    const cleanCat = (categoryFilter || "").trim();
    const rows = (await query(`
            SELECT r.*, u.username, u.first_name, u.last_name,
                COUNT(f.id) AS fav_count,
                EXISTS(
                    SELECT 1 FROM favorites fav
                    WHERE fav.recipe_id = r.id AND fav.user_id = $1
                ) AS is_favorite,
                cover_img.filename AS cover_filename,
                cover_img.thumb_filename AS cover_thumb_filename,
                (SELECT COUNT(*)::int FROM recipe_images ri WHERE ri.recipe_id = r.id) AS image_count
            FROM recipes r
            JOIN users u ON r.user_id = u.id
            LEFT JOIN favorites f ON r.id = f.recipe_id
            LEFT JOIN LATERAL (
                SELECT filename, thumb_filename
                FROM recipe_images
                WHERE recipe_id = r.id
                ORDER BY is_cover DESC, sort_order ASC, id ASC
                LIMIT 1
            ) cover_img ON true
            WHERE (
                u.username ILIKE '%' || $2 || '%'
                OR u.first_name ILIKE '%' || $2 || '%'
                OR r.title ILIKE '%' || $2 || '%'
                OR r.description ILIKE '%' || $2 || '%'
                OR r.ingredients ILIKE '%' || $2 || '%'
                OR r.instructions ILIKE '%' || $2 || '%'
                OR r.category ILIKE '%' || $2 || '%'
            )
            AND ($3 = '' OR r.category = $3)
            GROUP BY r.id, u.username, u.first_name, u.last_name, cover_img.filename, cover_img.thumb_filename
            ORDER BY r.id DESC;
        `, [userId, querySearch, cleanCat]));
    return rows.map(r => new Recipe(r)) || [];
}

export async function getRecipeById(id, userId = 0) {
    const rows = await query(`
        SELECT r.*, u.username, u.first_name, u.last_name,
            COUNT(f.id) AS fav_count,
            EXISTS(
                SELECT 1 FROM favorites fav
                WHERE fav.recipe_id = r.id AND fav.user_id = $2
            ) AS is_favorite
        FROM recipes r
        JOIN users u ON r.user_id = u.id
        LEFT JOIN favorites f ON r.id = f.recipe_id
        WHERE r.id = $1
        GROUP BY r.id, u.username, u.first_name, u.last_name;
    `, [id, userId]);
    if (rows.length === 0) return null;
    const recipe = new Recipe(rows[0]);
    const images = await getRecipeImages(recipe.recipeId);
    recipe.setImages(images);
    return recipe;
}

export async function toggleRecipeFeatured(recipeId) {
    const rows = await query(`
        UPDATE recipes
        SET is_featured = NOT COALESCE(is_featured, FALSE)
        WHERE id = $1
        RETURNING id, is_featured;
    `, [recipeId]);
    return rows[0] || null;
}
export async function getUserRecipes(userId, viewerId = 0) {
    const rows = (await query(`
        SELECT r.*, u.username, u.first_name, u.last_name,
            COUNT(f.id) AS fav_count,
            EXISTS(
                SELECT 1 FROM favorites fav
                WHERE fav.recipe_id = r.id AND fav.user_id = $2
            ) AS is_favorite,
            cover_img.filename AS cover_filename,
            cover_img.thumb_filename AS cover_thumb_filename,
            (SELECT COUNT(*)::int FROM recipe_images ri WHERE ri.recipe_id = r.id) AS image_count
        FROM recipes r
        JOIN users u ON r.user_id = u.id
        LEFT JOIN favorites f ON r.id = f.recipe_id
        LEFT JOIN LATERAL (
            SELECT filename, thumb_filename
            FROM recipe_images
            WHERE recipe_id = r.id
            ORDER BY is_cover DESC, sort_order ASC, id ASC
            LIMIT 1
        ) cover_img ON true
        WHERE r.user_id = $1
        GROUP BY r.id, u.username, u.first_name, u.last_name, cover_img.filename, cover_img.thumb_filename
        ORDER BY r.id DESC;
    `, [userId, viewerId]));
    return rows.map(r => new Recipe(r)) || [];
}

export async function getFeaturedRecipes(userId = 0) {
    const rows = (await query(`
        SELECT r.*, u.username, u.first_name, u.last_name,
            COUNT(f.id) AS fav_count,
            EXISTS(
                SELECT 1 FROM favorites fav
                WHERE fav.recipe_id = r.id AND fav.user_id = $1
            ) AS is_favorite,
            cover_img.filename AS cover_filename,
            cover_img.thumb_filename AS cover_thumb_filename,
            (SELECT COUNT(*)::int FROM recipe_images ri WHERE ri.recipe_id = r.id) AS image_count
        FROM recipes r
        JOIN users u ON r.user_id = u.id
        LEFT JOIN favorites f ON r.id = f.recipe_id
        LEFT JOIN LATERAL (
            SELECT filename, thumb_filename
            FROM recipe_images
            WHERE recipe_id = r.id
            ORDER BY is_cover DESC, sort_order ASC, id ASC
            LIMIT 1
        ) cover_img ON true
        GROUP BY r.id, u.username, u.first_name, u.last_name, cover_img.filename, cover_img.thumb_filename
        ORDER BY r.is_featured DESC, fav_count DESC, r.id DESC
        LIMIT 8;
    `, [userId]));
    return rows.map(r => new Recipe(r)) || [];
}

export async function getFavoriteRecipes(userId) {
    const rows = (await query(`
        SELECT r.*, u.username, u.first_name, u.last_name,
            COUNT(all_f.id) AS fav_count, 
            true AS is_favorite,
            cover_img.filename AS cover_filename,
            cover_img.thumb_filename AS cover_thumb_filename,
            (SELECT COUNT(*)::int FROM recipe_images ri WHERE ri.recipe_id = r.id) AS image_count
        FROM favorites fav
        JOIN recipes r ON fav.recipe_id = r.id
        JOIN users u ON r.user_id = u.id
        LEFT JOIN favorites all_f ON r.id = all_f.recipe_id
        LEFT JOIN LATERAL (
            SELECT filename, thumb_filename
            FROM recipe_images
            WHERE recipe_id = r.id
            ORDER BY is_cover DESC, sort_order ASC, id ASC
            LIMIT 1
        ) cover_img ON true
        WHERE fav.user_id = $1
        GROUP BY r.id, u.username, u.first_name, u.last_name, cover_img.filename, cover_img.thumb_filename
        ORDER BY r.id DESC;
    `, [userId]));
    return rows.map(r => new Recipe(r)) || [];
}

class Recipe {
    constructor(row) {
        this.recipeId = row.id;
        this.title = row.title;
        this.description = row.description;
        this.ingredients = row.ingredients;
        if (this.ingredients) {//used only for rendering with checkboxes
            this.ingredientsList = this.ingredients.split("\n").map(line => line.trim()).filter(line => line.length > 0);
        } else {
            this.ingredientsList = [];
        }
        this.instructions = row.instructions;
        this.prepTime = row.prep_time;//minutes
        this.cookTime = row.cook_time;//minutes
        this.servings = row.servings;
        this.category = row.category || "Other";
        this.isFeatured = Boolean(row.is_featured);
        this.userId = row.user_id;
        this.username = row.username;
        this.firstName = row.first_name || "";
        this.lastName = row.last_name || "";
        this.authorName = row.first_name || row.username;
        this.canEdit = false;
        this.favCount = Number(row.fav_count) || 0;
        this.isFavorite = row.is_favorite;
        this.coverFilename = row.cover_filename || null;
        this.coverThumbFilename = row.cover_thumb_filename || null;
        this.coverImageUrl = row.cover_filename ? `/uploads/${row.cover_filename}` : null;
        this.coverThumbUrl = row.cover_thumb_filename ? `/uploads/${row.cover_thumb_filename}` : null;
        this.imageCount = Number(row.image_count) || (this.coverFilename ? 1 : 0);
        this.images = [];
        this.hasImages = Boolean(this.coverImageUrl);
        this.remainingImageSlots = Math.max(0, MAX_IMAGES_PER_RECIPE - this.imageCount);

        // compare timestamps with 1 second buffer
        this.isUpdated = (new Date(row.updated_at) - new Date(row.created_at)) > 1000;

        // formatted as "Oct 31, 2026"
        this.createdAt = new Date(row.created_at).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric"
        });
        this.updatedAt = new Date(row.updated_at).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric"
        });
    }

    setImages(images = []) {
        this.images = images;
        this.imageCount = images.length;
        this.hasImages = images.length > 0;
        this.remainingImageSlots = Math.max(0, MAX_IMAGES_PER_RECIPE - images.length);
        const cover = images.find(img => img.isCover) || images[0] || null;
        this.coverFilename = cover ? cover.filename : null;
        this.coverThumbFilename = cover ? cover.thumbFilename : null;
        this.coverImageUrl = cover ? cover.url : null;
        this.coverThumbUrl = cover ? cover.thumbUrl : null;
    }

    isOwnedBy(userId) {
        this.canEdit = this.userId === userId;
        return this.canEdit;
    }

    saveEdit = async () => {
        await query(`
            UPDATE recipes
            SET user_id = $2,
                title = $3,
                description = $4,
                ingredients = $5,
                instructions = $6,
                prep_time = $7,
                cook_time = $8,
                servings = $9,
                category = $10,
                updated_at = NOW()
            WHERE id = $1;
        `, [this.recipeId, this.userId, this.title, this.description, this.ingredients, this.instructions, this.prepTime, this.cookTime, this.servings, this.category || "Other"]);
    }
    toggleFavorite = async (userId) => {
        if (!this.isFavorite) {
            await query(`
                INSERT INTO favorites (recipe_id, user_id)
                VALUES($1, $2);    
            `, [this.recipeId, userId]);
            this.favCount++;
        } else {
            await query(`
                DELETE FROM favorites
                WHERE recipe_id = $1 AND user_id = $2;    
            `, [this.recipeId, userId]);
            this.favCount = Math.max(0, this.favCount - 1);
        }
        this.isFavorite = !this.isFavorite;
    }
    delete = async () => {
        await query(`
            DELETE FROM recipes
            WHERE id = $1;    
        `, [this.recipeId]);
    }
}
