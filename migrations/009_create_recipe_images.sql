-- 009_create_recipe_images.sql
-- Store metadata & filenames for uploaded recipe photos (files stored on disk / Docker volume).
CREATE TABLE IF NOT EXISTS recipe_images (
    id SERIAL PRIMARY KEY,
    recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    filename VARCHAR(255) NOT NULL,
    thumb_filename VARCHAR(255) NOT NULL,
    is_cover BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_recipe_images_recipe_id
    ON recipe_images (recipe_id, is_cover DESC, sort_order ASC, id ASC);
