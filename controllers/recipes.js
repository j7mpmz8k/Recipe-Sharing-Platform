import express from "express";
import { loadRecipes, loadUserProfile } from "../middleware/content.js";
import { requireAuth, isAdminUser } from "../middleware/auth.js";
import { uploadLimiter } from "../middleware/rateLimiter.js";
import {
    recipePhotosUpload,
    processAndSaveImages,
    deleteImageFiles,
    MAX_IMAGES_PER_RECIPE
} from "../middleware/upload.js";
import {
    createRecipe,
    getRecipeById,
    toggleRecipeFeatured,
    getRecipeImages,
    addRecipeImages,
    deleteRecipeImagesByIds,
    setCoverImage,
    ensureCoverImage
} from "../models/recipes.js";
const recipesRouter = express.Router();
const userRecipiesRouter = express.Router();

recipesRouter.use(loadRecipes);

userRecipiesRouter.get("/my-recipes", requireAuth, loadUserProfile, async (req, res) => {
    res.render("my-recipes");
});

recipesRouter.get("/", (req, res) => {
    res.render("recipes/index");
});

recipesRouter.get("/new", requireAuth, (req, res) => {
    res.render("recipes/new");
});

recipesRouter.post("/", requireAuth, uploadLimiter, recipePhotosUpload, async (req, res) => {
    const { title, description, prep_time, cook_time, servings, ingredients, instructions, category } = req.body;
    if (req.uploadError) {
        return res.status(400).render("recipes/new", { error: req.uploadError, formData: req.body });
    }

    let savedImages = [];
    try {
        savedImages = await processAndSaveImages(req.files || []);
    } catch (err) {
        return res.status(400).render("recipes/new", {
            error: err.message || "Could not process one of the uploaded photos.",
            formData: req.body
        });
    }

    try {
        const recipeId = await createRecipe(title, description, ingredients, instructions, prep_time, cook_time, servings, req.user.id, req.user.username, category);
        if (savedImages.length > 0) {
            await addRecipeImages(recipeId, savedImages, true);
        }
        res.redirect(`/recipes/${recipeId}`);
    } catch (err) {
        await deleteImageFiles(savedImages);
        throw err;
    }
});

recipesRouter.get("/:id", async (req, res, next) => {
    const currentUserId = req.user ? req.user.id : 0;
    const recipe = await getRecipeById(req.params.id, currentUserId);
    if (!recipe) {
        return next({ status: 404 });
    }
    if (req.session) {
        recipe.isOwnedBy(req.user.id);
    }
    res.locals.recipe = recipe;
    res.render("recipes/show");
});

recipesRouter.get("/:id/edit", requireAuth, async (req, res, next) => {
    const recipe = await getRecipeById(req.params.id, req.user.id);
    if (!recipe) {
        return next({ status: 404 });
    } else if (!recipe.isOwnedBy(req.user.id)) {
        return next({ status: 403 });
    } else {
        res.locals.recipe = recipe;
        res.render("recipes/edit");
    }
});

recipesRouter.post("/:id", requireAuth, uploadLimiter, recipePhotosUpload, async (req, res, next) => {
    const recipe = await getRecipeById(req.params.id, req.user.id);
    if (!recipe) {
        return next({ status: 404 });
    } else if (!recipe.isOwnedBy(req.user.id)) {
        return next({ status: 403 });
    } else {
        const { title, description, prep_time, cook_time, servings, ingredients, instructions, category, remove_image_ids, cover_image_id } = req.body;
        if (req.uploadError) {
            res.locals.recipe = recipe;
            return res.status(400).render("recipes/edit", { error: req.uploadError });
        }

        const rawRemoveIds = Array.isArray(remove_image_ids)
            ? remove_image_ids
            : (remove_image_ids ? [remove_image_ids] : []);
        const existingIds = new Set(recipe.images.map(img => img.id));
        const validRemoveIds = rawRemoveIds
            .map(id => parseInt(id, 10))
            .filter(id => !Number.isNaN(id) && existingIds.has(id));

        const newFiles = req.files || [];
        const remainingCount = recipe.images.length - validRemoveIds.length;
        if (remainingCount + newFiles.length > MAX_IMAGES_PER_RECIPE) {
            res.locals.recipe = recipe;
            return res.status(400).render("recipes/edit", {
                error: `A recipe can have at most ${MAX_IMAGES_PER_RECIPE} photos. Remove an existing photo before adding more.`
            });
        }

        let savedImages = [];
        try {
            savedImages = await processAndSaveImages(newFiles);
        } catch (err) {
            res.locals.recipe = recipe;
            return res.status(400).render("recipes/edit", {
                error: err.message || "Could not process one of the uploaded photos."
            });
        }

        recipe.title = title;
        recipe.description = description;
        recipe.prepTime = prep_time || 0;
        recipe.cookTime = cook_time || 0;
        recipe.servings = servings || 0;
        recipe.ingredients = ingredients;
        recipe.instructions = instructions;
        recipe.category = category || "Other";
        try {
            await recipe.saveEdit();
            const deletedRows = await deleteRecipeImagesByIds(recipe.recipeId, validRemoveIds);
            if (savedImages.length > 0) {
                await addRecipeImages(recipe.recipeId, savedImages, remainingCount === 0);
            }
            const parsedCoverId = parseInt(cover_image_id, 10);
            if (!Number.isNaN(parsedCoverId) && !validRemoveIds.includes(parsedCoverId)) {
                await setCoverImage(recipe.recipeId, parsedCoverId);
            } else {
                await ensureCoverImage(recipe.recipeId);
            }
            await deleteImageFiles(deletedRows);
        } catch (err) {
            await deleteImageFiles(savedImages);
            throw err;
        }
        res.redirect(`/recipes/${recipe.recipeId}`);
    }
});

// Admin toggle featured recipe on homepage
recipesRouter.post("/:id/feature", requireAuth, async (req, res) => {
    if (!isAdminUser(req.user.id)) {
        return res.status(403).json({ success: false, error: "Admin privilege required" });
    }
    const updated = await toggleRecipeFeatured(req.params.id);
    if (!updated) {
        return res.status(404).json({ success: false, error: "Recipe not found" });
    }
    res.json({ success: true, isFeatured: updated.is_featured });
});



recipesRouter.post("/:id/favorite", requireAuth, async (req, res, next) => {
    const recipe = req.recipes.find(i => i.recipeId == req.params.id);
    if (!recipe) {
        next({ status: 404 });
    } else {
        await recipe.toggleFavorite(req.user.id);
        res.json({ 
            isFavorite: recipe.isFavorite,
            favoriteCount: recipe.favCount
        });
    }
})

recipesRouter.post("/:id/delete", requireAuth, async (req, res, next) => {
    const recipe = req.recipes.find(i => i.recipeId == req.params.id);
    if (!recipe) {
        next({ status: 404 });
    } else if (!recipe.canEdit) {
        next({ status: 403 });
    } else {
        const images = await getRecipeImages(recipe.recipeId);
        await recipe.delete();
        await deleteImageFiles(images);
        res.redirect("/recipes");
    }
})

export { recipesRouter, userRecipiesRouter }
