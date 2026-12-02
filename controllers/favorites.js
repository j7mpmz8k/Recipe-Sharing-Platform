// controllers/favorites.js
// Renders the signed-in member's saved favorite recipes page (/favorites).

import express from "express";
import { loadFavoriteRecipes } from "../middleware/content.js";
import { requireAuth } from "../middleware/auth.js";

const favRouter = express.Router();

favRouter.get("/favorites", requireAuth, loadFavoriteRecipes, (req, res) => {
    res.render("favorites");
});

export default favRouter;
