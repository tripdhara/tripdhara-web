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

    it('should keep homestay at 1 unit and add per-adult charge when maxAdults is crossed', async () => {
        mockPackage.aggregate.mockReturnValue({
            session: jest.fn().mockResolvedValue(buildAggregateResult({
                category_slug: 'homestay',
                category_name: 'Homestay',
                item: {
                    id: validItemId,
                    title: 'Cozy Homestay',
                    photo: 'https://example.com/photo.jpg',
                    pricing: { basePrice: 2000, gst: 0, serviceTax: 0, discountType: 'flat', discount: 0, maxAdults: 4, extraBedPrice: 600 },
                    isActive: true
                }
            }))
        });

        // 3 adults <= maxAdults (4), even if units: 3 is sent, homestay books 1 unit * 2 nights = 4000
        const withinCapacity = await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate, units: 3, adults: 3 }
        });
        expect(withinCapacity.occupancy.units).toBe(1);
        expect(withinCapacity.pricing.subTotal).toBe(4000);

        // 5 adults > maxAdults (4) -> unit stays 1, adds 1 extra adult * 600 * 2 nights = 5200
        const overflowCapacity = await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate, units: 1, adults: 5 }
        });
        expect(overflowCapacity.occupancy.units).toBe(1);
        expect(overflowCapacity.pricing.subTotal).toBe(5200);
    });

    it('should calculate trekking/rafting/bungeeJumping per adult by days including same-day', async () => {
        mockPackage.aggregate.mockReturnValue({
            session: jest.fn().mockResolvedValue(buildAggregateResult({
                category_slug: 'rafting',
                category_name: 'Rafting',
                item: {
                    id: validItemId,
                    title: 'Ganga Rafting',
                    photo: 'https://example.com/photo.jpg',
                    pricing: { basePrice: 1000, gst: 0, serviceTax: 0, discountType: 'flat', discount: 0 },
                    isActive: true
                }
            }))
        });

        // Same-day booking (1 day) for 2 adults = 2000
        const sameDay = await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate: startDate, adults: 2 }
        });
        expect(sameDay.occupancy.units).toBe(2);
        expect(sameDay.pricing.subTotal).toBe(2000);

        // 3 inclusive days (startDate..endDate where endDate = startDate + 2) for 2 adults = 6000
        const multiDay = await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate, adults: 2 }
        });
        expect(multiDay.occupancy.units).toBe(2);
        expect(multiDay.pricing.subTotal).toBe(6000);
    });

    it('should handle vehicleRental/customTrip sharing vs per-unit and maxAdults overflow by days', async () => {
        mockPackage.aggregate.mockReturnValue({
            session: jest.fn().mockResolvedValue(buildAggregateResult({
                category_slug: 'bike-scooter-rental',
                category_name: 'Bike/Scooter Rental',
                item: {
                    id: validItemId,
                    title: 'Himalayan 450',
                    photo: 'https://example.com/photo.jpg',
                    pricing: { basePrice: 1000, gst: 0, serviceTax: 0, discountType: 'flat', discount: 0, maxAdults: 2 },
                    isActive: true
                }
            }))
        });

        // 2 adults sharing 1 bike (units: 1) over 3 inclusive days = 1 unit, 3000
        const sharedBike = await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate, units: 1, adults: 2 }
        });
        expect(sharedBike.occupancy.units).toBe(1);
        expect(sharedBike.pricing.subTotal).toBe(3000);

        // 3 adults exceeding maxAdults (2) with units: 1 -> auto scales to 2 bikes, 6000
        const overflowBike = await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate, units: 1, adults: 3 }
        });
        expect(overflowBike.occupancy.units).toBe(2);
        expect(overflowBike.pricing.subTotal).toBe(6000);

        // 2 adults wanting per-adult bike (units: 2) -> 2 bikes, 6000
        const perUnitBike = await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate, units: 2, adults: 2 }
        });
        expect(perUnitBike.occupancy.units).toBe(2);
        expect(perUnitBike.pricing.subTotal).toBe(6000);
    });

    it('should keep chardhamTour at 1 unit and add per-adult charge when maxAdults is crossed', async () => {
        mockPackage.aggregate.mockReturnValue({
            session: jest.fn().mockResolvedValue(buildAggregateResult({
                category_slug: 'chardham-tour',
                category_name: 'Chardham Tour',
                item: {
                    id: validItemId,
                    title: 'Chardham Yatra',
                    photo: 'https://example.com/photo.jpg',
                    pricing: { basePrice: 5000, gst: 0, serviceTax: 0, discountType: 'flat', discount: 0, maxAdults: 4 },
                    isActive: true
                }
            }))
        });

        // 4 adults <= maxAdults (4), ignores units: 3 -> 1 unit * 3 days = 15000
        const withinTour = await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate, units: 3, adults: 4 }
        });
        expect(withinTour.occupancy.units).toBe(1);
        expect(withinTour.pricing.subTotal).toBe(15000);

        // 5 adults > maxAdults (4) -> unit stays 1, adds 1 extra adult * (5000/4 = 1250) * 3 days = 18750
        const overflowTour = await initiateBooking({
            userId: validUserId,
            itemId: validItemId,
            body: { startDate, endDate, units: 1, adults: 5 }
        });
        expect(overflowTour.occupancy.units).toBe(1);
        expect(overflowTour.pricing.subTotal).toBe(18750);
    });
});
