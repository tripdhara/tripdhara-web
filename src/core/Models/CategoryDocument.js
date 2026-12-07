import mongoose from 'mongoose';
import { DEFAULTS } from '../Constants/index.js';

const CategoryDocumentSchema = new mongoose.Schema({
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: DEFAULTS.TRUE, index: DEFAULTS.TRUE },
    name: { type: String, required: DEFAULTS.TRUE, trim: DEFAULTS.TRUE },
    slug: { type: String, lowercase: DEFAULTS.TRUE, trim: DEFAULTS.TRUE },
    scope: { type: String, enum: ['CATEGORY', 'ITEM'], default: 'ITEM', required: DEFAULTS.TRUE },
    isMandatory: { type: Boolean, default: DEFAULTS.FALSE },
    isActive: { type: Boolean, default: DEFAULTS.TRUE }
}, {
    timestamps: DEFAULTS.TRUE,
    toJSON: { virtuals: DEFAULTS.TRUE, getters: DEFAULTS.TRUE, minimize: DEFAULTS.FALSE },
    toObject: { virtuals: DEFAULTS.TRUE, getters: DEFAULTS.TRUE, minimize: DEFAULTS.FALSE }
});

CategoryDocumentSchema.index({ category_slug: 1, slug: 1 }, { unique: DEFAULTS.TRUE });
CategoryDocumentSchema.index({ category_slug: 1, isActive: 1 });

const CategoryDocument = mongoose.models.CategoryDocument || mongoose.model('CategoryDocument', CategoryDocumentSchema);
export default CategoryDocument;
