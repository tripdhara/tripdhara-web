import { jest } from '@jest/globals';
import {
    createMockMongoose,
    createDynamicModel,
    createMockModels,
    createMockQueryHelpers
} from '../../utils/mockHelpers.js';
import { RESPONSE_MESSAGES, BOOKING_STATUS, PAYMENT_STATUS } from '@/core/Constants/index.js';

const mockMongoose = createMockMongoose();
mockMongoose.Types.ObjectId.isValid = jest.fn((id) => typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id));
jest.unstable_mockModule('mongoose', () => ({
    __esModule: true,
    default: mockMongoose,
    Schema: mockMongoose.Schema,
    model: mockMongoose.model,
    models: mockMongoose.models,
    Types: mockMongoose.Types
}));

const mockPackage = createDynamicModel({
    schema: { paths: {}, path: jest.fn() }
});
const mockBooking = createDynamicModel();
const mockCoupon = createDynamicModel();
const mockVendorClosure = createDynamicModel();
const allMockModels = createMockModels({
    Package: mockPackage,
    Booking: mockBooking,
    Coupon: mockCoupon,
    VendorClosure: mockVendorClosure
});
const mockGetCategoriesBy = jest.fn();
const mockGetUserById = jest.fn();
const mockGetBy = jest.fn();

const mockQueryHelpers = createMockQueryHelpers({
    getCategoriesBy: mockGetCategoriesBy,
    getUserById: mockGetUserById,
    getBy: mockGetBy
});

jest.unstable_mockModule('@/core/Models/Package.js', () => ({ default: mockPackage }));
jest.unstable_mockModule('@/core/Models/Booking.js', () => ({ default: mockBooking }));
jest.unstable_mockModule('@/core/Models/Coupon.js', () => ({ default: mockCoupon }));
jest.unstable_mockModule('@/core/Models/VendorClosure.js', () => ({ default: mockVendorClosure }));
jest.unstable_mockModule('@/core/Models/index.js', () => allMockModels);
jest.unstable_mockModule('@/core/Helpers/queryHelpers.js', () => mockQueryHelpers);

const mockAppConfig = jest.fn();
jest.unstable_mockModule('@/core/Lib/appConfig.js', () => ({
    getAppConfig: mockAppConfig
}));

const mockMasterService = {
    getVendorActiveMatchCriteria: jest.fn(() => ({ status: 'active' })),
    isVendorOperational: jest.fn(),
    isCategoryVerified: jest.fn()
};
jest.unstable_mockModule('@/core/Services/MasterService.js', () => ({
    default: mockMasterService
}));

const mockNotificationService = {
    notifyBookingStatus: jest.fn().mockResolvedValue(true)
};
const mockInventoryService = {
    checkAvailabilityRange: jest.fn()
};

jest.unstable_mockModule('@/core/Services/Traveller/InventoryService.js', () => ({
    default: mockInventoryService
}));

jest.unstable_mockModule('@/core/Services/General/NotificationService.js', () => ({
    default: mockNotificationService
}));

const { initiateBooking } = await import('@/core/Helpers/Booking/booking.js');

describe('Helpers: Booking/booking.js', () => {
    const validItemId = '6b0e4ca58914a5309df5d126';
    const validUserId = '6b0e4ca58914a5309df5d111';
    const validVendorId = '6b0e4ca58914a5309df5d222';
    const validCatalogId = '6b0e4ca58914a5309df5d333';

    const offsetDate = (days) => {
        const d = new Date();
        d.setDate(d.getDate() + days);
        return d.toISOString().split('T')[0];
    };
    const startDate = offsetDate(5);
    const endDate = offsetDate(7);
    const pastDate = offsetDate(-2);

    const buildAggregateResult = (overrides = {}) => ([{
        catalog_id: validCatalogId,
        category_id: '6b0e3bed0590bc906b30adad',
        category_slug: 'hotel',
        category_name: 'Hotel',
        item: {
            id: validItemId,
            title: 'Mountain Suite',
            photo: 'https://example.com/photo.jpg',
            pricing: { basePrice: 1000, gst: 10, serviceTax: 0, discountType: 'flat', discount: 0, maxAdults: 2 },
            isActive: true
        },
        business: {
            id: validVendorId,
            businessName: 'Himalayan Stays',
            ownerName: 'Aarav',
            isOperating: true,
            isApproved: true,
            bankDetails: {}
        },
        ...overrides
    }]);

    beforeEach(() => {
        jest.clearAllMocks();
        mockGetCategoriesBy.mockResolvedValue([
            { _id: '6b0e3bed0590bc906b30adad', name: 'Hotel', slug: 'hotel', isActive: true },
            { _id: '6b0e3bed0590bc906b30adae', name: 'Custom Trip', slug: 'custom-trip', isActive: true }
        ]);
        mockAppConfig.mockResolvedValue({ tax: { gst: 18, service_tax: 0 } });
        mockMasterService.isVendorOperational.mockResolvedValue(true);
        mockMasterService.isCategoryVerified.mockResolvedValue(true);
        mockGetUserById.mockResolvedValue({ _id: validUserId, name: 'Ananya', phone: '9999999999', email: 'a@test.com' });
        mockInventoryService.checkAvailabilityRange.mockResolvedValue({ available: true });
        mockGetBy.mockResolvedValue(null);
        mockPackage.aggregate.mockReturnValue({
            session: jest.fn().mockResolvedValue(buildAggregateResult())
        });
        mockBooking.create.mockImplementation(async (docs) => docs.map(d => ({
            ...d,
            _id: '6b0e4ca58914a5309df5d999',
            toObject: () => ({ ...d, _id: '6b0e4ca58914a5309df5d999' })
        })));
    });

    it('should throw not found error when itemId is invalid or missing', async () => {
        await expect(initiateBooking({
            userId: validUserId,
            body: { startDate, endDate },
            itemId: 'invalid-id'
        })).rejects.toThrow(RESPONSE_MESSAGES.PACKAGE.NOT_FOUND);

        await expect(initiateBooking({
            userId: validUserId,
            body: { startDate, endDate },
            itemId: null
        })).rejects.toThrow(RESPONSE_MESSAGES.PACKAGE.NOT_FOUND);
    });

    it('should throw bad request when startDate or endDate is invalid, in the past, or inverted', async () => {
        await expect(initiateBooking({
            userId: validUserId,
            body: { startDate: 'not-a-date', endDate },
            itemId: validItemId
        })).rejects.toThrow('Invalid startDate or endDate format');

        await expect(initiateBooking({
            userId: validUserId,
            body: { startDate: pastDate, endDate },
            itemId: validItemId
        })).rejects.toThrow('Check-in date cannot be in the past.');

        await expect(initiateBooking({
            userId: validUserId,
            body: { startDate: endDate, endDate: startDate },
            itemId: validItemId
        })).rejects.toThrow('Check-out date must be after check-in date.');
    });

    it('should apply coupon_code discount and compute pricing accurately', async () => {
        mockGetBy.mockImplementation(async (Model, cond) => {
            if (Model === mockCoupon && cond.code === 'WINTER25') {
                return {
                    code: 'WINTER25',
                    discountType: 'percentage',
                    value: 25,
                    usageLimit: 100,
                    usedCount: 1,
                    isActive: true,
                    expiryDate: new Date(Date.now() + 86400000)
                };
            }
            return null;
        });

        const result = await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: {
                startDate,
                endDate,
                units: '2',
                coupon_code: 'winter25',
                adults: '3',
                children: '0',
                includeMe: true,
                guestDetails: [
                    { name: 'Ananya Patel', phone: '9907384136' },
                    { name: 'Sneha Patel', phone: '6178756687' }
                ]
            }
        });

        // 2 nights * 2 units * 1000 = 4000 subTotal; 25% coupon = 1000; postCoupon = 3000; 10% tax = 300; total = 3300
        expect(result.status).toBe(BOOKING_STATUS.PENDING);
        expect(result.paymentStatus).toBe(PAYMENT_STATUS.UNPAID);
        expect(result.occupancy.units).toBe(2);
        expect(result.occupancy.adults).toBe(3);
        expect(result.occupancy.guestDetails).toHaveLength(2);
        expect(result.pricing).toEqual(expect.objectContaining({
            subTotal: 4000,
            coupon: 'WINTER25',
            couponAmount: 1000,
            tax: 300,
            total: 3300
        }));
        expect(mockInventoryService.checkAvailabilityRange).toHaveBeenCalledTimes(2);
        expect(mockNotificationService.notifyBookingStatus).toHaveBeenCalledWith('6b0e4ca58914a5309df5d999', 'created');
    });

    it('should reject expired or invalid coupon_code', async () => {
        mockGetBy.mockImplementation(async (Model) => {
            if (Model === mockCoupon) {
                return {
                    code: 'EXPIRED10',
                    discountType: 'fixed',
                    value: 100,
                    isActive: true,
                    expiryDate: new Date(Date.now() - 86400000)
                };
            }
            return null;
        });

        await expect(initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate, coupon_code: 'EXPIRED10' }
        })).rejects.toThrow('This coupon has expired.');
    });

    it('should block booking when vendor is on closure for booking dates or category unverified', async () => {
        mockGetBy.mockImplementation(async (Model) => {
            if (Model === mockVendorClosure) return { _id: 'closure1' };
            return null;
        });

        await expect(initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate }
        })).rejects.toThrow('This vendor is currently closed or unavailable for the selected dates.');

        mockGetBy.mockResolvedValue(null);
        mockMasterService.isCategoryVerified.mockResolvedValue(false);

        await expect(initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate }
        })).rejects.toThrow('This package category is currently unavailable for booking.');
    });

    it('should map custom-trip slug to customTrip schemaKey for inventory check', async () => {
        mockPackage.aggregate.mockReturnValue({
            session: jest.fn().mockResolvedValue(buildAggregateResult({
                category_slug: 'custom-trip',
                category_name: 'Custom Trip'
            }))
        });

        await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate }
        });

        expect(mockInventoryService.checkAvailabilityRange).toHaveBeenCalledWith(
            validVendorId,
            validItemId,
            'customTrip',
            expect.any(Date),
            expect.any(Date),
            1,
            expect.anything()
        );
    });
});
