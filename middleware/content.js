// middleware/content.js
// Middleware helpers that fetch recipes or member profile collections for Handlebars views.

import { getAllRecipes, getFeaturedRecipes, RECIPE_CATEGORIES } from "../models/recipes.js";
import { getUserData } from "../models/users.js";

function getViewerId(req) {
    if (req.user && req.user.id) {
        return req.user.id;
    }
    return 0;
}

async function populateProfileLocals(req, res, next, targetUserId, options) {
    if (!targetUserId) {
        return next({ status: 404 });
    }
    const viewerId = getViewerId(req);
    const userProfile = await getUserData(targetUserId, viewerId, options);
    if (!userProfile) {
        return next({ status: 404 });
    }
    res.locals.userProfile = userProfile;
    next();
}

export async function loadRecipes(req, res, next) {
    const viewerId = getViewerId(req);
    const search = req.query.search || "";
    const category = req.query.category || "";
    const recipes = await getAllRecipes(viewerId, search, category);

    req.recipes = recipes;
    res.locals.recipes = recipes;
    res.locals.recipeCategories = RECIPE_CATEGORIES;
    res.locals.searchQuery = search;
    res.locals.categoryFilter = category;
    res.locals.encodedSearchQuery = encodeURIComponent(search);
    res.locals.encodedCategoryFilter = encodeURIComponent(category);
    next();
}

export async function loadFeaturedRecipes(req, res, next) {
    const viewerId = getViewerId(req);
    const recipes = await getFeaturedRecipes(viewerId);
    req.recipes = recipes;
    res.locals.recipes = recipes;
    next();
}

export async function loadUserProfile(req, res, next) {
    return populateProfileLocals(req, res, next, req.params.id, {
        includeRecipes: true,
        includeFavorites: false
    });
}

export async function loadMyRecipes(req, res, next) {
    return populateProfileLocals(req, res, next, getViewerId(req), {
        includeRecipes: true,
        includeFavorites: false
    });
}

export async function loadFavoriteRecipes(req, res, next) {
    return populateProfileLocals(req, res, next, getViewerId(req), {
        includeRecipes: false,
        includeFavorites: true
    });
}
