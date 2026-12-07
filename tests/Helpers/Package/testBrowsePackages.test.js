import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import { createMockQueryHelpers } from '../../utils/mockHelpers.js';

const mockGetCategoriesBy = jest.fn();
const mockGetCategoryBySlug = jest.fn();
const mockGetManyBy = jest.fn().mockResolvedValue([]);
const mockGetAppConfig = jest.fn();
const mockPackageAggregate = jest.fn();

const allQueryHelperExports = createMockQueryHelpers({
    getManyBy: mockGetManyBy,
    getCategoriesBy: mockGetCategoriesBy,
    getCategoryBySlug: mockGetCategoryBySlug
});

jest.unstable_mockModule('@/core/Helpers/queryHelpers.js', () => allQueryHelperExports);

jest.unstable_mockModule('@/core/Lib/appConfig.js', () => ({
    getAppConfig: mockGetAppConfig
}));

jest.unstable_mockModule('@/core/Models/Package.js', () => ({
    default: {
        aggregate: mockPackageAggregate,
        schema: {
            paths: {},
            path: jest.fn()
        }
    }
}));

const { getPackageItemById } = await import('@/core/Helpers/Package/testBrowsePackages.js');

describe('Helpers: Package/testBrowsePackages.js - getPackageItemById', () => {
    const validItemId = new mongoose.Types.ObjectId().toString();
    const validUserId = new mongoose.Types.ObjectId().toString();
    const sampleCategories = [
        { _id: new mongoose.Types.ObjectId(), name: 'Hotel', slug: 'hotel', isActive: true }
    ];

    beforeEach(() => {
        jest.clearAllMocks();
        mockGetCategoriesBy.mockResolvedValue(sampleCategories);
        mockGetAppConfig.mockResolvedValue({ tax: { service_tax: 5 } });
        mockPackageAggregate.mockResolvedValue([]);
    });

    it('returns null for invalid itemId without querying database', async () => {
        const result = await getPackageItemById('invalid-id');
        expect(result).toBeNull();
        expect(mockGetCategoriesBy).not.toHaveBeenCalled();
        expect(mockPackageAggregate).not.toHaveBeenCalled();
    });

    it('returns null when no active categories exist (prevents empty $or error)', async () => {
        mockGetCategoriesBy.mockResolvedValue([]);

        const result = await getPackageItemById(validItemId);
        expect(result).toBeNull();
        expect(mockPackageAggregate).not.toHaveBeenCalled();
    });

    it('falls back processing_fee to 0 when config or tax is missing', async () => {
        mockGetAppConfig.mockResolvedValue({});
        mockPackageAggregate.mockResolvedValue([{ id: validItemId, pricing: { basePrice: 1000, processing_fee: 0 } }]);

        const result = await getPackageItemById(validItemId);
        expect(result).toEqual({ id: validItemId, pricing: { basePrice: 1000, processing_fee: 0 } });

        const pipeline = mockPackageAggregate.mock.calls[0][0];
        const finalProject = pipeline[pipeline.length - 1].$project;
        expect(finalProject.pricing.$mergeObjects[1]).toEqual({ processing_fee: 0 });
    });

    it('enforces active/non-deleted item, vendor active KYC, closures, category docs, sorted reviews, and processing_fee in pipeline', async () => {
        const expected = { id: validItemId, title: 'Mountain Retreat', pricing: { basePrice: 5000, processing_fee: 5 } };
        mockPackageAggregate.mockResolvedValue([expected]);

        const result = await getPackageItemById(validItemId, validUserId);
        expect(result).toEqual(expected);

        const pipeline = mockPackageAggregate.mock.calls[0][0];

        // 1. Top-level $match filters soft-deleted Package docs and targets itemId
        expect(pipeline[0].$match.$and[0].$or).toEqual([
            { deletedAt: null },
            { deletedAt: { $exists: false } }
        ]);
        expect(pipeline[1]).toEqual({ $limit: 1 });

        // 2. Subdocument $filter enforces isActive: true and deletedAt == null
        const subFilter = pipeline[2].$project.item.$concatArrays[0].$map.input.$filter;
        expect(subFilter.cond.$and).toEqual(
            expect.arrayContaining([
                { $eq: ['$$sub.isActive', true] },
                { $eq: [{ $ifNull: ['$$sub.deletedAt', null] }, null] }
            ])
        );

        // 3. Compliance stages for vendors, vendorclosures, vendordocuments, and sorted reviews
        const lookupFroms = pipeline
            .filter(stage => stage.$lookup)
            .map(stage => stage.$lookup.from);
        expect(lookupFroms).toEqual(['vendors', 'vendorclosures', 'vendordocuments', 'reviews', 'wishlists']);

        const reviewsLookup = pipeline.find(stage => stage.$lookup?.from === 'reviews').$lookup;
        expect(reviewsLookup.pipeline).toEqual(
            expect.arrayContaining([{ $sort: { createdAt: -1 } }])
        );

        // 4. Final $project formats id, title fallback, location fallback, and pricing.processing_fee
        const finalProject = pipeline[pipeline.length - 1].$project;
        expect(finalProject._id).toBe(0);
        expect(finalProject.id).toEqual({ $toString: '$item._id' });
        expect(finalProject.title).toEqual({ $ifNull: ['$item.title', '$item.name'] });
        expect(finalProject.location).toEqual({
            $ifNull: ['$item.location.coordinates.coordinates', '$item.location.coordinates']
        });
        expect(finalProject.pricing).toEqual({
            $mergeObjects: [
                { $ifNull: ['$item.pricing', {}] },
                { processing_fee: 5 }
            ]
        });
    });
});
