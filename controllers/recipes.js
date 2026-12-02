// controllers/recipes.js
// Routes for browsing, creating, viewing, editing, favoriting, featuring, and deleting recipes.

import express from "express";
import { loadRecipes, loadMyRecipes } from "../middleware/content.js";
import { requireAuth, isAdminUser } from "../middleware/auth.js";
import { uploadLimiter } from "../middleware/rateLimiter.js";
import {
    recipePhotosUpload,
    processAndSaveImages,
    deleteImageFiles,
    MAX_IMAGES_PER_RECIPE
} from "../middleware/upload.js";
import {
    RECIPE_CATEGORIES,
    createRecipe,
    getRecipeById,
    toggleRecipeFeatured,
    toggleRecipeFavorite,
    getRecipeImages,
    addRecipeImages,
    deleteRecipeImagesByIds,
    setCoverImage,
    ensureCoverImage
} from "../models/recipes.js";

function buildFormValuesFromBody(body) {
    return {
        title: body.title || "",
        category: body.category || "Other",
        description: body.description || "",
        prepTime: body.prep_time || "",
        cookTime: body.cook_time || "",
        servings: body.servings || "",
        ingredients: body.ingredients || "",
        instructions: body.instructions || ""
    };
}

function applyBodyEditsToRecipe(recipe, body) {
    recipe.title = body.title || "";
    recipe.description = body.description || "";
    recipe.prepTime = body.prep_time || "";
    recipe.cookTime = body.cook_time || "";
    recipe.servings = body.servings || "";
    recipe.ingredients = body.ingredients || "";
    recipe.instructions = body.instructions || "";
    recipe.category = body.category || "Other";
}

function renderEditError(res, recipe, body, errorMessage) {
    applyBodyEditsToRecipe(recipe, body);
    res.locals.recipe = recipe;
    return res.status(400).render("recipes/edit", {
        error: errorMessage,
        formValues: recipe,
        recipeCategories: RECIPE_CATEGORIES
    });
}

const recipesRouter = express.Router();
const userRecipesRouter = express.Router();

userRecipesRouter.get("/my-recipes", requireAuth, loadMyRecipes, (req, res) => {
    res.render("my-recipes");
});

// Only load the full recipe catalog on the browse/search index route
recipesRouter.get("/", loadRecipes, (req, res) => {
    res.render("recipes/index");
});

recipesRouter.get("/new", requireAuth, (req, res) => {
    res.render("recipes/new", {
        formValues: { category: "Other" },
        recipeCategories: RECIPE_CATEGORIES
    });
});

recipesRouter.post("/", requireAuth, uploadLimiter, recipePhotosUpload, async (req, res) => {
    const { title, description, prep_time, cook_time, servings, ingredients, instructions, category } = req.body;
    const formValues = buildFormValuesFromBody(req.body);

    if (req.uploadError) {
        return res.status(400).render("recipes/new", {
            error: req.uploadError,
            formValues: formValues,
            recipeCategories: RECIPE_CATEGORIES
        });
    }

    let savedImages = [];
    try {
        savedImages = await processAndSaveImages(req.files || []);
    } catch (err) {
        return res.status(400).render("recipes/new", {
            error: err.message || "Could not process one of the uploaded photos.",
            formValues: formValues,
            recipeCategories: RECIPE_CATEGORIES
        });
    }

    try {
        const recipeId = await createRecipe(
            title,
            description,
            ingredients,
            instructions,
            prep_time,
            cook_time,
            servings,
            req.user.id,
            category
        );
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
    const viewerId = req.user ? req.user.id : 0;
    const recipe = await getRecipeById(req.params.id, viewerId);
    if (!recipe) {
        return next({ status: 404 });
    }
    res.locals.recipe = recipe;
    if (recipe.coverImageUrl) {
        res.locals.ogImageUrl = `${req.protocol}://${req.get("host")}${recipe.coverImageUrl}`;
    }
    res.render("recipes/show");
});

recipesRouter.get("/:id/edit", requireAuth, async (req, res, next) => {
    const recipe = await getRecipeById(req.params.id, req.user.id);
    if (!recipe) {
        return next({ status: 404 });
    }
    if (!recipe.canEdit) {
        return next({ status: 403 });
    }
    res.locals.recipe = recipe;
    res.render("recipes/edit", {
        formValues: recipe,
        recipeCategories: RECIPE_CATEGORIES
    });
});

recipesRouter.post("/:id", requireAuth, uploadLimiter, recipePhotosUpload, async (req, res, next) => {
    const recipe = await getRecipeById(req.params.id, req.user.id);
    if (!recipe) {
        return next({ status: 404 });
    }
    if (!recipe.canEdit) {
        return next({ status: 403 });
    }

    const { title, description, prep_time, cook_time, servings, ingredients, instructions, category, remove_image_ids, cover_image_id } = req.body;
    if (req.uploadError) {
        return renderEditError(res, recipe, req.body, req.uploadError);
    }

    let rawRemoveIds = [];
    if (Array.isArray(remove_image_ids)) {
        rawRemoveIds = remove_image_ids;
    } else if (remove_image_ids) {
        rawRemoveIds = [remove_image_ids];
    }

    const existingIds = new Set(recipe.images.map((img) => img.id));
    const validRemoveIds = [];
    for (const rawId of rawRemoveIds) {
        const parsedId = parseInt(rawId, 10);
        if (!Number.isNaN(parsedId) && existingIds.has(parsedId)) {
            validRemoveIds.push(parsedId);
        }
    }

    const newFiles = req.files || [];
    const remainingCount = recipe.images.length - validRemoveIds.length;
    if (remainingCount + newFiles.length > MAX_IMAGES_PER_RECIPE) {
        return renderEditError(
            res,
            recipe,
            req.body,
            `A recipe can have at most ${MAX_IMAGES_PER_RECIPE} photos. Remove an existing photo before adding more.`
        );
    }

    let savedImages = [];
    try {
        savedImages = await processAndSaveImages(newFiles);
    } catch (err) {
        return renderEditError(
            res,
            recipe,
            req.body,
            err.message || "Could not process one of the uploaded photos."
        );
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
});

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
    const result = await toggleRecipeFavorite(req.params.id, req.user.id);
    if (!result) {
        return next({ status: 404 });
    }
    res.json(result);
});

recipesRouter.post("/:id/delete", requireAuth, async (req, res, next) => {
    const recipe = await getRecipeById(req.params.id, req.user.id);
    if (!recipe) {
        return next({ status: 404 });
    }
    if (!recipe.canEdit) {
        return next({ status: 403 });
    }
    const images = await getRecipeImages(recipe.recipeId);
    await recipe.delete();
    await deleteImageFiles(images);
    res.redirect("/recipes");
});

export { recipesRouter, userRecipesRouter };
