import { jest } from '@jest/globals';
import { createMockCacheService } from '../../../../utils/mockHelpers.js';

const mockUser = {
    findById: jest.fn()
};

const mockBaseAuthService = {
    updateUserProfile: jest.fn()
};

const mockSOSService = {
    updateEmergencyContacts: jest.fn(),
    triggerSOS: jest.fn()
};

const mockNotificationService = {
    getUnreadCount: jest.fn()
};

const mockCacheService = createMockCacheService();

const mockCloudinary = {
    uploadToCloudinary: jest.fn()
};

const mockHelpers = {
    userAuthResponse: jest.fn(),
    getUserById: jest.fn(),
    getBusinessById: jest.fn(),
    getBusinessByUserId: jest.fn(),
    getPackageBy: jest.fn(),
    getVendorDocumentsBy: jest.fn(),
    getBookingsBy: jest.fn(),
    getReviewsBy: jest.fn(),
    getDisputesBy: jest.fn(),
    getCategoryDocumentsBy: jest.fn(),
    updateById: jest.fn(),
    itemsFormate: jest.fn(),
    itemBusinessPayload: jest.fn(),
    transformAuthResponse: jest.fn((u) => u)
};

jest.unstable_mockModule('@/core/Models/User.js', () => ({
    default: mockUser
}));

jest.unstable_mockModule('@/core/Services/Auth/index.js', () => ({
    BaseAuthService: mockBaseAuthService,
    UserAuthService: {}
}));

jest.unstable_mockModule('@/core/Services/General/SOSService.js', () => ({
    default: mockSOSService
}));

jest.unstable_mockModule('@/core/Services/General/NotificationService.js', () => ({
    default: mockNotificationService,
    notificationEmitter: { on: jest.fn(), emit: jest.fn() }
}));

jest.unstable_mockModule('@/core/Services/CacheService.js', () => ({
    default: mockCacheService
}));

jest.unstable_mockModule('@/core/Helpers/cloudinary.js', () => mockCloudinary);

jest.unstable_mockModule('@/core/Helpers/index.js', () => mockHelpers);

const { default: ProfileController } = await import('@/core/Http/Controllers/Auth/User/ProfileController.js');
const { HTTP_STATUS } = await import('@/core/Constants/index.js');

describe('Industry Standard: Auth User ProfileController', () => {
    let mockReq;

    beforeEach(() => {
        jest.clearAllMocks();
        mockReq = {
            user: { id: 'user_session_123' },
            payload: {}
        };
    });

    it('[getProfile] should return authenticated user profile', async () => {
        mockHelpers.getUserById.mockResolvedValue({ _id: 'user_session_123', name: 'John Doe' });
        mockHelpers.userAuthResponse.mockResolvedValue({ id: 'user_session_123', name: 'John Doe' });

        const res = await ProfileController.getProfile(mockReq);
        expect(res.status).toBe(HTTP_STATUS.OK);
        expect(mockHelpers.getUserById).toHaveBeenCalledWith('user_session_123');
        expect(mockHelpers.userAuthResponse).toHaveBeenCalled();
    });

    it('[toggleAccountStatus] should toggle account status correctly', async () => {
        const fakeUser = {
            _id: 'user_session_123',
            status: 'pending',
            isVerified: true
        };
        mockHelpers.getUserById.mockResolvedValue(fakeUser);
        mockHelpers.updateById.mockResolvedValue({ ...fakeUser, status: 'active' });
        mockReq.payload = { status: true };

        const res = await ProfileController.toggleAccountStatus(mockReq);
        expect(res.status).toBe(HTTP_STATUS.OK);
        expect(mockHelpers.getUserById).toHaveBeenCalledWith('user_session_123', 'status isVerified');
        expect(mockHelpers.updateById).toHaveBeenCalled();
    });

    it('[updateProfile] should sanitize fields and update profile via BaseAuthService', async () => {
        mockReq.payload = {
            name: 'Updated Name',
            bio: 'Hiker and Adventurer',
            unallowedSecretField: 'hack'
        };
        mockBaseAuthService.updateUserProfile.mockResolvedValue({
            id: 'user_session_123',
            name: 'Updated Name',
            bio: 'Hiker and Adventurer'
        });

        const res = await ProfileController.updateProfile(mockReq);
        expect(res.status).toBe(HTTP_STATUS.OK);
        expect(mockBaseAuthService.updateUserProfile).toHaveBeenCalledWith(
            'user_session_123',
            expect.objectContaining({ name: 'Updated Name', bio: 'Hiker and Adventurer' })
        );
        expect(mockBaseAuthService.updateUserProfile).not.toHaveBeenCalledWith(
            'user_session_123',
            expect.objectContaining({ unallowedSecretField: 'hack' })
        );
    });

    it('[updateProfileImage] should reject if no profile image file is provided', async () => {
        mockReq.payload = {};
        const res = await ProfileController.updateProfileImage(mockReq);
        expect(res.status).toBe(HTTP_STATUS.BAD_REQUEST);
    });

    it('[updateProfileImage] should upload to cloudinary and update user profile', async () => {
        mockReq.payload = { profileImage: 'data:image/png;base64,...' };
        mockCloudinary.uploadToCloudinary.mockResolvedValue({ url: 'https://cloudinary.com/avatar.png' });
        mockBaseAuthService.updateUserProfile.mockResolvedValue({
            id: 'user_session_123',
            profileImage: 'https://cloudinary.com/avatar.png'
        });

        const res = await ProfileController.updateProfileImage(mockReq);
        expect(res.status).toBe(HTTP_STATUS.OK);
        expect(mockCloudinary.uploadToCloudinary).toHaveBeenCalled();
        expect(mockBaseAuthService.updateUserProfile).toHaveBeenCalledWith(
            'user_session_123',
            { profileImage: 'https://cloudinary.com/avatar.png' }
        );
    });

    it('[updateEmergencyContacts] should update contacts array via SOSService', async () => {
        mockReq.payload = {
            emergencyContact: [{ name: 'Dad', phone: '9876543210', relationship: 'Father' }]
        };
        mockSOSService.updateEmergencyContacts.mockResolvedValue(true);

        const res = await ProfileController.updateEmergencyContacts(mockReq);
        expect(res.status).toBe(HTTP_STATUS.OK);
        expect(mockSOSService.updateEmergencyContacts).toHaveBeenCalledWith(
            'user_session_123',
            mockReq.payload.emergencyContact
        );
    });

    it('[triggerSOS] should invoke SOSService trigger', async () => {
        mockReq.payload = { latitude: 30.3165, longitude: 78.0322 };
        mockSOSService.triggerSOS.mockResolvedValue({ _id: 'alert_1', status: 'active' });

        const res = await ProfileController.triggerSOS(mockReq);
        expect(res.status).toBe(HTTP_STATUS.CREATED);
        expect(mockSOSService.triggerSOS).toHaveBeenCalledWith(
            'user_session_123',
            mockReq.payload
        );
    });

    it('[checkProfile] should return cached payload without hitting DB on cache hit', async () => {
        const userId = '507f1f77bcf86cd799439011';
        const cachedPayload = { isVerified: true, status: true, vendor: null };
        mockReq.user.id = userId;
        mockCacheService.get.mockResolvedValue(cachedPayload);

        const res = await ProfileController.checkProfile(mockReq);
        const body = await res.json();

        expect(res.status).toBe(HTTP_STATUS.OK);
        expect(body.data).toEqual(cachedPayload);
        expect(mockCacheService.get).toHaveBeenCalledWith(`user:profile:check:${userId}`);
        expect(mockHelpers.getUserById).not.toHaveBeenCalled();
    });

    it('[checkProfile] should return 404 when user is not found', async () => {
        mockReq.user.id = '507f1f77bcf86cd799439011';
        mockCacheService.get.mockResolvedValue(null);
        mockHelpers.getUserById.mockResolvedValue(null);
        mockHelpers.getBusinessByUserId.mockResolvedValue(null);
        mockNotificationService.getUnreadCount.mockResolvedValue(0);

        const res = await ProfileController.checkProfile(mockReq);
        expect(res.status).toBe(HTTP_STATUS.NOT_FOUND);
        expect(mockCacheService.set).not.toHaveBeenCalled();
    });

    it('[checkProfile] should return null vendor when user has no business and cache result', async () => {
        const userId = '507f1f77bcf86cd799439011';
        mockReq.user.id = userId;
        mockCacheService.get.mockResolvedValue(null);
        mockHelpers.getUserById.mockResolvedValue({ isVerified: true, isVendorVerified: false, termsAccepted: true, status: 'active' });
        mockHelpers.getBusinessByUserId.mockResolvedValue(null);
        mockNotificationService.getUnreadCount.mockResolvedValue(2);

        const res = await ProfileController.checkProfile(mockReq);
        const body = await res.json();

        expect(res.status).toBe(HTTP_STATUS.OK);
        expect(body.data).toEqual({
            isVerified: true,
            isVendorVerified: false,
            termsAccepted: true,
            status: true,
            vendor: null
        });
        expect(mockHelpers.getPackageBy).not.toHaveBeenCalled();
        expect(mockCacheService.set).toHaveBeenCalledWith(`user:profile:check:${userId}`, body.data, 60);
    });

    it('[checkProfile] should build vendorData including category_document array and expiry status', async () => {
        const userId = '507f1f77bcf86cd799439011';
        const businessId = '507f1f77bcf86cd799439012';
        mockReq.user.id = userId;
        mockCacheService.get.mockResolvedValue(null);

        mockHelpers.getUserById.mockResolvedValue({ isVerified: true, isVendorVerified: true, termsAccepted: true, status: 'active' });
        mockHelpers.getBusinessByUserId.mockResolvedValue({
            _id: businessId,
            profileType: 'business',
            isOperating: true,
            isApproved: true,
            status: 'active',
            trustBadge: 'verified',
            category: [{ name: 'Homestay', slug: 'homestay' }],
            businessName: 'Himalayan Stay',
            ownerName: 'Gaurav',
            businessNumber: '9876543210',
            address: { addressLine1: 'Mall Road', state: 'UK', pincode: '248001' },
            bankDetails: {
                accountHolderName: 'Gaurav',
                accountNumber: '123456',
                ifscCode: 'SBIN0001',
                bankName: 'SBI',
                razorpayFundAccountId: 'fa_1',
                cancelledCheque: { url: 'https://x/c.png', status: 'verified' }
            },
            documents: {
                panCard: { url: 'https://x/pan.png', status: 'verified' },
                aadharCard: [
                    { url: 'https://x/af.png', status: 'verified' },
                    { url: 'https://x/ab.png', status: 'verified' }
                ],
                businessRegistration: { url: 'https://x/reg.png', status: 'verified' }
            },
            closurePeriods: []
        });
        mockNotificationService.getUnreadCount.mockResolvedValue(12);

        mockHelpers.getPackageBy.mockResolvedValue({
            homestay: [{ _id: 'p1', isActive: true }, { _id: 'p2', isActive: false }]
        });
        mockHelpers.getVendorDocumentsBy.mockResolvedValue([
            {
                category_slug: 'homestay',
                document_slug: 'safety-audit',
                url: 'https://x/doc.png',
                status: 'verified',
                expiry_date: '2020-01-01T00:00:00.000Z'
            }
        ]);
        mockHelpers.getCategoryDocumentsBy.mockResolvedValue([
            { name: 'Safety Audit', slug: 'safety-audit', category_slug: 'homestay', isMandatory: true }
        ]);
        mockHelpers.getBookingsBy.mockResolvedValue([
            {
                status: 'completed',
                paymentStatus: 'paid',
                startDate: '2026-11-01T00:00:00.000Z',
                endDate: '2026-11-05T00:00:00.000Z',
                pricing: { total: 1000 },
                payout: { amount: 0, status: 'pending' }
            }
        ]);
        mockHelpers.getReviewsBy.mockResolvedValue([{ rating: 5 }, { rating: 4 }]);
        mockHelpers.getDisputesBy.mockResolvedValue([{ status: 'open' }, { status: 'resolved_refunded' }]);

        const res = await ProfileController.checkProfile(mockReq);
        const body = await res.json();

        expect(res.status).toBe(HTTP_STATUS.OK);
        expect(body.data.vendor.bank_details_setup).toEqual({
            isFundAccountLinked: true,
            hasCancelledCheque: true,
            cancelled_cheque_status: 'verified'
        });
        expect(body.data.vendor.business_document).toBe(true);
        expect(body.data.vendor.business_document_list).toHaveLength(4);
        expect(body.data.vendor.category_document).toEqual([
            {
                category_name: 'Homestay',
                category_slug: 'homestay',
                document_status: 'expired',
                documents: [
                    {
                        document_name: 'Safety Audit',
                        is_mandatory: true,
                        status: 'expired',
                        url: 'https://x/doc.png',
                        issue_date: null,
                        expiry_date: '2020-01-01T00:00:00.000Z',
                        reject_reason: null
                    }
                ]
            }
        ]);
        expect(body.data.vendor.package_summary).toEqual({ total_items: 2, active_items: 1 });
        expect(body.data.vendor.booking_stats).toMatchObject({
            total_bookings: 1,
            completed_bookings: 1,
            total_revenue: 1000,
            withdrawn_amount: 882,
            earnings: 1000
        });
        expect(body.data.vendor.rating).toEqual({ average: 4.5, count: 2 });
        expect(body.data.vendor.disputes).toEqual({ open: 1, resolved: 1 });
        expect(body.data.vendor.onboarding.isReadyToAcceptBookings).toBe(false);
        expect(body.data.vendor.unreadNotifications).toBe(12);
        expect(mockCacheService.set).toHaveBeenCalledWith(`user:profile:check:${userId}`, body.data, 60);
    });
});
