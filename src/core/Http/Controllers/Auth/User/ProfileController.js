import mongoose from 'mongoose';
import User from '@/core/Models/User.js';
import Booking from '@/core/Models/Booking.js';
import Review from '@/core/Models/Review.js';
import Dispute from '@/core/Models/Dispute.js';
import { BaseAuthService, UserAuthService } from '@/core/Services/Auth/index.js';
import { HTTP_STATUS, RESPONSE_MESSAGES, STATUS, BOOKING_STATUS, PAYMENT_STATUS, PAYOUT_STATUS } from '@/core/Constants/index.js';
import { uploadToCloudinary } from '@/core/Helpers/cloudinary.js';
import { businessPayload, getBusinessById, getBusinessByUserId, getPackageBy, getUserById, getVendorDocumentsBy, updateById, itemsFormate, transformAuthResponse, userAuthResponse, itemBusinessPayload, getVendorDocumentsByUserId, getBookingsBy, getReviewsBy, getDisputesBy } from '@/core/Helpers/index.js';
import Controller from '@/core/Controllers/Controller.js';
import UserEvents from '@/core/Events/UserEvents.js';

import CacheService from '@/core/Services/CacheService.js';
import SOSService from '@/core/Services/General/SOSService.js';
import NotificationService from '@/core/Services/General/NotificationService.js';
import { getLogger } from '@/core/Lib/logger.js';
import { NOTIFICATION } from '@/core/Constants/notification.js';

class ProfileController extends Controller {

    async getProfile(req) {
        try {
            const userId = req.user.id;
            const user = await getUserById(userId);
            if (!user) return this.error(HTTP_STATUS.NOT_FOUND, RESPONSE_MESSAGES.USER.NOT_FOUND);
            const result = await userAuthResponse(user);
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.SUCCESS.FETCHED, result);
        } catch (error) {
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

    async toggleAccountStatus(req) {
        try {
            const { status } = req.payload;
            if (typeof status !== 'boolean') return this.error(HTTP_STATUS.BAD_REQUEST, RESPONSE_MESSAGES.ERROR.INVALID_REQUEST);

            const user = await getUserById(req.user.id, 'status isVerified');
            if (!user) return this.error(HTTP_STATUS.NOT_FOUND, RESPONSE_MESSAGES.ERROR.NOT_FOUND);
            if ([STATUS.BLOCKED, STATUS.SUSPENDED, STATUS.DELETED].includes(user.status)) return this.error(HTTP_STATUS.FORBIDDEN, RESPONSE_MESSAGES.ERROR.FORBIDDEN);

            const newStatus = status ? (user.isVerified ? STATUS.ACTIVE : STATUS.PENDING) : STATUS.INACTIVE;
            await updateById(User, req.user.id, { status: newStatus });

            try {
                await CacheService.del(`user:profile:${req.user.id}`);
                await CacheService.del(`user:profile:full:${req.user.id}`);
            } catch (cacheError) {
                getLogger().warn({ err: cacheError, userId: req.user.id }, '[ProfileController:toggleStatus] Cache invalidation failed');
            }
            const message = newStatus === STATUS.ACTIVE ? RESPONSE_MESSAGES.AUTH.ACTIVATED : (newStatus === STATUS.INACTIVE ? RESPONSE_MESSAGES.AUTH.DEACTIVATED : RESPONSE_MESSAGES.SUCCESS.UPDATED);
            return this.success(HTTP_STATUS.OK, message);
        } catch (error) {
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, error.message);
        }
    }

    async updateProfile(req) {
        try {
            const body = req.payload;
            const allowedFields = ['name', 'phone', 'gender', 'dateOfBirth', 'bloodGroup', 'designation', 'bio', 'website', 'socialLinks', 'emergencyContacts', 'address', 'preferences', 'profileImage', 'expertise', 'medicalConditions', 'experience'];
            const updates = {};
            Object.keys(body).forEach(key => {
                if (allowedFields.includes(key) && body[key] !== undefined) updates[key] = body[key];
            });

            // 3. Emergency contacts normalization
            if (updates.emergencyContacts && !Array.isArray(updates.emergencyContacts)) updates.emergencyContacts = [updates.emergencyContacts];
            if (typeof updates.expertise === 'string') updates.expertise = updates.expertise.split(',').map(item => item.trim()).filter(Boolean);
            if (typeof updates.medicalConditions === 'string') updates.medicalConditions = updates.medicalConditions.split(',').map(item => item.trim()).filter(Boolean);
            if (updates.experience !== undefined) updates.experience = Number(updates.experience) || 0;

            // 5. Notifications boolean normalization
            if (updates.preferences?.notifications) {
                updates.preferences = {
                    ...updates.preferences,
                    notifications: Object.fromEntries(
                        Object.entries(updates.preferences.notifications).map(([key, val]) => [key, [true, 'true', '1', 1].includes(val)])
                    )
                };
            }

            // 6. Delegate profile update to BaseAuthService for standardized response payload & Redis caching
            const updatedProfile = await BaseAuthService.updateUserProfile(req.user.id, updates);
            if (updatedProfile?.email) await UserEvents.emitAsync(NOTIFICATION.KEY.USER.PROFILE.UPDATED, { identifier: updatedProfile.email, details: updatedProfile });
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.USER.UPDATED);
        } catch (error) {
            if (error?.isOperational) return this.error(error.statusCode, error.message);
            getLogger().error({ err: error, userId: req.user?.id }, '[ProfileController:updateProfile] Error');
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

    async updateProfileImage(req) {
        try {
            const file = req.payload?.profileImage;
            if (!file) return this.error(HTTP_STATUS.BAD_REQUEST, RESPONSE_MESSAGES.VALIDATION.REQUIRED_FIELDS);

            const result = await uploadToCloudinary(file, `profile/${req.user.id}`);
            const responseData = await BaseAuthService.updateUserProfile(req.user.id, { profileImage: result.url });
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.VENDOR.PERSONAL_AVATAR_UPDATED, responseData);
        } catch (error) {
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

    async getVendorProfile(req, { params }) {
        try {
            const userId = req.user.id;
            const vendorId = params.userId;
            const business = await getBusinessByUserId(vendorId);
            if (!business) return this.error(HTTP_STATUS.NOT_FOUND, RESPONSE_MESSAGES.VENDOR.NOT_FOUND);
            const businessId = business._id.toString();
            const categories = business.category;
            const packages = await getPackageBy({ vendor: businessId }) || {};
            const items = await itemsFormate(packages, categories, userId);
            const responseData = {
                ...itemBusinessPayload(business),
                items
            };
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.VENDOR.FETCHED, responseData);
        } catch (error) {
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

    async getBusinessProfile(req, { params }) {
        try {
            const userId = req.user.id;
            const businessId = params.businessId;
            const business = await getBusinessById(businessId);
            if (!business) return this.error(HTTP_STATUS.NOT_FOUND, RESPONSE_MESSAGES.VENDOR.NOT_FOUND);
            const categories = business.category;
            const packages = await getPackageBy({ vendor: businessId }) || {};
            const items = await itemsFormate(packages, categories, userId);
            const responseData = {
                ...itemBusinessPayload(business),
                items
            };
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.VENDOR.FETCHED, responseData);
        } catch (error) {
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

    async upgradeToVendor(req) {
        try {
            if (!req.user?.id) return this.error(HTTP_STATUS.UNAUTHORIZED, RESPONSE_MESSAGES.AUTH.UNAUTHORIZED);
            const result = await UserAuthService.upgradeToVendor(req.user.id);
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.AUTH.UPGRADED, result);
        } catch (error) {
            return this.error(HTTP_STATUS.BAD_REQUEST, error.message);
        }
    }

    async downgradeToTraveller(req) {
        try {
            if (!req.user?.id) return this.error(HTTP_STATUS.UNAUTHORIZED, RESPONSE_MESSAGES.AUTH.UNAUTHORIZED);
            const result = await UserAuthService.downgradeToTraveller(req.user.id);
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.AUTH.DOWNGRADED, result);
        } catch (error) {
            return this.error(HTTP_STATUS.BAD_REQUEST, error.message);
        }
    }

    async updateEmergencyContacts(req) {
        try {
            const user = req.user;
            if (!user) return this.error(HTTP_STATUS.UNAUTHORIZED, RESPONSE_MESSAGES.AUTH.UNAUTHORIZED);

            const body = req.payload || {};

            let emergencyContacts = null;
            if (Array.isArray(body.emergencyContacts)) emergencyContacts = body.emergencyContacts;
            else if (Array.isArray(body.emergencyContact)) emergencyContacts = body.emergencyContact;

            if (!emergencyContacts) return this.error(HTTP_STATUS.BAD_REQUEST, 'emergencyContacts must be an array.');
            await SOSService.updateEmergencyContacts(user.id, emergencyContacts);
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.SOS.CONTACTS_UPDATED);
        } catch (error) {
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

    async triggerSOS(req) {
        try {
            const location = req.payload;
            const alert = await SOSService.triggerSOS(req.user.id, location);
            return this.success(HTTP_STATUS.CREATED, RESPONSE_MESSAGES.SOS.ALERT_TRIGGERED, alert);
        } catch (error) {
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

    async checkProfile(req) {
        try {
            const userId = this.ensureAuth(req);
            const packageProjection = 'homestay._id homestay.isActive hotel._id hotel.isActive camping._id camping.isActive trekking._id trekking.isActive rafting._id rafting.isActive bungeeJumping._id bungeeJumping.isActive vehicleRental._id vehicleRental.isActive chardhamTour._id chardhamTour.isActive customTrip._id customTrip.isActive';
            const [user, business, unreadCount] = await Promise.all([
                getUserById(userId, 'isVerified status isVendorVerified'),
                getBusinessByUserId(userId, 'isOperating isApproved status trustBadge category bankDetails documents address businessName ownerName rating', null),
                NotificationService.getUnreadCount(userId).catch(() => 0)
            ]);

            const businessId = business._id.toString();
            if (businessId) {
                const [pkg, categoryDocuments, bookings, reviews, disputesList] = await Promise.all([
                    getPackageBy({ vendor: businessId }, packageProjection),
                    getVendorDocumentsBy({ vendor: businessId }, 'category_slug document_slug url issue_date expiry_date status rejection_reason'),
                    getBookingsBy({ vendor: businessId }, 'status startDate endDate paymentStatus pricing.total payout.amount payout.status verification.endVerifiedAt'),
                    getReviewsBy({ vendor: businessId, isVisible: true }, 'rating'),
                    getDisputesBy({ vendor: businessId }, 'status')
                ]);
            }

            let vendorData = null;

            if (vendor) {
                let vendorObjectId = vendor._id;
                try {
                    vendorObjectId = new mongoose.Types.ObjectId(vendor._id);
                } catch (e) {
                    getLogger().warn({ err: e, vendorId: vendor._id }, '[ProfileController:getDashboardStats] Failed to cast vendorId to ObjectId');
                }

                let userObjectId = userId;
                try {
                    userObjectId = new mongoose.Types.ObjectId(userId);
                } catch (e) {
                    getLogger().warn({ err: e, userId }, '[ProfileController:getDashboardStats] Failed to cast userId to ObjectId');
                }

                const startOfToday = new Date();
                startOfToday.setHours(0, 0, 0, 0);
                const endOfToday = new Date();
                endOfToday.setHours(23, 59, 59, 999);
                const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);

                const packageProjection = 'homestay._id homestay.isActive hotel._id hotel.isActive camping._id camping.isActive trekking._id trekking.isActive rafting._id rafting.isActive bungeeJumping._id bungeeJumping.isActive vehicleRental._id vehicleRental.isActive chardhamTour._id chardhamTour.isActive customTrip._id customTrip.isActive';

                // 2. Concurrently fetch Package catalog, Booking aggregation stats, Vendor documents, Reviews, Disputes & Notifications
                const [pkg, bookingStatsResult, hasCategoryDocsCheck, reviewStatsResult, disputeStatsResult, unreadCount] = await Promise.all([
                    getPackageBy({ vendor: vendor._id }, packageProjection),
                    Booking.aggregate([
                        { $match: { vendor: vendorObjectId } },
                        {
                            $project: {
                                status: 1,
                                startDate: 1,
                                endDate: 1,
                                paymentStatus: 1,
                                'pricing.total': 1,
                                'payout.amount': 1,
                                'payout.status': 1,
                                'verification.endVerifiedAt': 1
                            }
                        },
                        {
                            $group: {
                                _id: null,
                                totalBookings: { $sum: 1 },
                                confirmedBookings: { $sum: { $cond: [{ $eq: ["$status", BOOKING_STATUS.CONFIRMED] }, 1, 0] } },
                                todayBookings: {
                                    $sum: {
                                        $cond: [
                                            {
                                                $and: [
                                                    { $gte: ["$startDate", startOfToday] },
                                                    { $lte: ["$startDate", endOfToday] },
                                                    { $in: ["$status", [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.ONGOING]] }
                                                ]
                                            },
                                            1,
                                            0
                                        ]
                                    }
                                },
                                cancelledBookings: { $sum: { $cond: [{ $eq: ["$status", BOOKING_STATUS.CANCELLED] }, 1, 0] } },
                                completedBookings: { $sum: { $cond: [{ $eq: ["$status", BOOKING_STATUS.COMPLETED] }, 1, 0] } },
                                pendingBookings: { $sum: { $cond: [{ $eq: ["$status", BOOKING_STATUS.PENDING] }, 1, 0] } },
                                ongoingBookings: { $sum: { $cond: [{ $eq: ["$status", BOOKING_STATUS.ONGOING] }, 1, 0] } },
                                totalRevenue: {
                                    $sum: {
                                        $cond: [
                                            { $in: ["$paymentStatus", [PAYMENT_STATUS.PAID, 'paid']] },
                                            { $ifNull: ["$pricing.total", 0] },
                                            0
                                        ]
                                    }
                                },
                                withdrawnAmount: {
                                    $sum: {
                                        $cond: [
                                            {
                                                $and: [
                                                    { $eq: ["$status", BOOKING_STATUS.COMPLETED] },
                                                    { $ne: ["$payout.status", 'paid'] },
                                                    {
                                                        $or: [
                                                            { $lte: ["$endDate", threeDaysAgo] },
                                                            { $lte: ["$verification.endVerifiedAt", threeDaysAgo] }
                                                        ]
                                                    }
                                                ]
                                            },
                                            {
                                                $multiply: [
                                                    {
                                                        $cond: [
                                                            { $gt: [{ $ifNull: ["$payout.amount", 0] }, 0] },
                                                            "$payout.amount",
                                                            { $ifNull: ["$pricing.total", 0] }
                                                        ]
                                                    },
                                                    0.882
                                                ]
                                            },
                                            0
                                        ]
                                    }
                                },
                                pendingAmount: {
                                    $sum: {
                                        $cond: [
                                            {
                                                $and: [
                                                    { $ne: ["$payout.status", 'paid'] },
                                                    {
                                                        $or: [
                                                            {
                                                                $and: [
                                                                    { $eq: ["$status", BOOKING_STATUS.COMPLETED] },
                                                                    { $gt: ["$endDate", threeDaysAgo] }
                                                                ]
                                                            },
                                                            {
                                                                $and: [
                                                                    { $in: ["$paymentStatus", [PAYMENT_STATUS.PAID, 'paid']] },
                                                                    { $in: ["$status", [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.ONGOING, BOOKING_STATUS.PENDING]] }
                                                                ]
                                                            }
                                                        ]
                                                    }
                                                ]
                                            },
                                            {
                                                $multiply: [
                                                    {
                                                        $cond: [
                                                            { $gt: [{ $ifNull: ["$payout.amount", 0] }, 0] },
                                                            "$payout.amount",
                                                            { $ifNull: ["$pricing.total", 0] }
                                                        ]
                                                    },
                                                    0.882
                                                ]
                                            },
                                            0
                                        ]
                                    }
                                },
                                earnings: {
                                    $sum: {
                                        $cond: [
                                            { $eq: ["$status", BOOKING_STATUS.COMPLETED] },
                                            { $ifNull: ["$pricing.total", 0] },
                                            0
                                        ]
                                    }
                                }
                            }
                        }
                    ]),
                    getVendorDocumentsBy({ vendor: vendor._id }, '_id', null, null, { limit: 1 }),
                    Review.aggregate([
                        { $match: { vendor: vendorObjectId, isVisible: true } },
                        {
                            $group: {
                                _id: null,
                                avgRating: { $avg: "$rating" },
                                totalReviews: { $sum: 1 }
                            }
                        }
                    ]),
                    Dispute.aggregate([
                        { $match: { vendor: vendorObjectId } },
                        {
                            $group: {
                                _id: null,
                                openDisputes: {
                                    $sum: {
                                        $cond: [{ $in: ["$status", ["open", "investigating"]] }, 1, 0]
                                    }
                                },
                                resolvedDisputes: {
                                    $sum: {
                                        $cond: [{ $in: ["$status", ["resolved_refunded", "resolved_rejected"]] }, 1, 0]
                                    }
                                }
                            }
                        }
                    ]),
                    NotificationService.getUnreadCount(userId).catch(() => 0)
                ]);
                const stats = bookingStatsResult?.[0] || {};
                const bookingStats = {
                    totalBookings: stats.totalBookings || 0,
                    confirmedBookings: stats.confirmedBookings || 0,
                    todayBookings: stats.todayBookings || 0,
                    cancelledBookings: stats.cancelledBookings || 0,
                    completedBookings: stats.completedBookings || 0,
                    pendingBookings: stats.pendingBookings || 0,
                    ongoingBookings: stats.ongoingBookings || 0,
                    totalRevenue: Math.round((stats.totalRevenue || 0) * 100) / 100,
                    withdrawnAmount: Math.round((stats.withdrawnAmount || 0) * 100) / 100,
                    pendingAmount: Math.round((stats.pendingAmount || 0) * 100) / 100,
                    earnings: Math.round((stats.earnings || 0) * 100) / 100
                };

                const closures = vendor.closurePeriods || [];
                const closurePeriods = closures.map(c => ({
                    startDate: c.startDate ? new Date(c.startDate).toISOString().split('T')[0] : '',
                    endDate: c.endDate ? new Date(c.endDate).toISOString().split('T')[0] : '',
                    reason: c.reason || 'Maintenance'
                }));

                const packageCategories = ['homestay', 'hotel', 'camping', 'trekking', 'rafting', 'bungeeJumping', 'vehicleRental', 'chardhamTour', 'customTrip'];
                let totalPackageItems = 0;
                let activePackageItems = 0;

                packageCategories.forEach(key => {
                    if (Array.isArray(pkg?.[key])) {
                        totalPackageItems += pkg[key].length;
                        activePackageItems += pkg[key].filter(item => item.isActive !== false).length;
                    }
                });

                const packages = {
                    homestay: Boolean(pkg?.homestay && pkg.homestay.length > 0),
                    hotel: Boolean(pkg?.hotel && pkg.hotel.length > 0),
                    camping: Boolean(pkg?.camping && pkg.camping.length > 0),
                    trekking: Boolean(pkg?.trekking && pkg.trekking.length > 0),
                    rafting: Boolean(pkg?.rafting && pkg.rafting.length > 0),
                    bungeeJumping: Boolean(pkg?.bungeeJumping && pkg.bungeeJumping.length > 0),
                    vehicleRental: Boolean(pkg?.vehicleRental && pkg.vehicleRental.length > 0),
                    chardhamTour: Boolean(pkg?.chardhamTour && pkg.chardhamTour.length > 0),
                    customTrip: Boolean(pkg?.customTrip && pkg.customTrip.length > 0)
                };

                const packageSummary = {
                    totalItems: totalPackageItems,
                    activeItems: activePackageItems
                };

                const reviewStats = reviewStatsResult?.[0] || {};
                const rating = {
                    average: reviewStats.avgRating ? Math.round(reviewStats.avgRating * 10) / 10 : (vendor.rating?.average || 0),
                    count: reviewStats.totalReviews || (vendor.rating?.count || 0)
                };

                const disputeStats = disputeStatsResult?.[0] || {};
                const disputes = {
                    open: disputeStats.openDisputes || 0,
                    resolved: disputeStats.resolvedDisputes || 0
                };

                const hasPan = Boolean(vendor.documents?.panCard?.url || vendor.personalPanCard);
                const hasAadhar = Array.isArray(vendor.documents?.aadharCard) && vendor.documents.aadharCard.some(d => Boolean(d?.url));
                const hasCategoryDocs = Boolean(hasCategoryDocsCheck && hasCategoryDocsCheck?.length > 0);
                const hasDocuments = Boolean((hasPan && hasAadhar) || hasCategoryDocs);
                const hasBasicInfo = Boolean(vendor.businessName && vendor.ownerName);
                const hasAddress = Boolean((vendor.address?.addressLine1 || vendor.address?.city) && vendor.address?.state);
                const hasCategory = Boolean(vendor.category && Array.isArray(vendor.category) && vendor.category.length > 0);
                const hasBankDetails = Boolean(vendor.bankDetails?.accountNumber && vendor.bankDetails?.ifscCode);
                const hasPackages = Object.values(packages).some(Boolean);

                const checklist = [hasBasicInfo, hasAddress, hasCategory, hasDocuments, hasBankDetails, hasPackages];
                const completedSteps = checklist.filter(Boolean).length;
                const profileCompletion = Math.round((completedSteps / checklist.length) * 100);
                const isReadyToAcceptBookings = Boolean(vendor.isOperating && vendor.isApproved && (vendor.status === STATUS.ACTIVE || vendor.status === 'active' || vendor.status === 'verified') && hasBankDetails && hasPackages);

                const onboarding = {
                    profileCompletion,
                    isReadyToAcceptBookings,
                    steps: {
                        basicInfo: hasBasicInfo,
                        address: hasAddress,
                        category: hasCategory,
                        documents: hasDocuments,
                        bankDetails: hasBankDetails,
                        packages: hasPackages
                    }
                };

                const payoutSetup = {
                    isFundAccountLinked: Boolean(vendor.bankDetails?.razorpayFundAccountId),
                    hasCancelledCheque: Boolean(vendor.bankDetails?.cancelledCheque?.url)
                };

                vendorData = {
                    isOperating: Boolean(vendor.isOperating),
                    isApproved: Boolean(vendor.isApproved),
                    status: Boolean(vendor.status === STATUS.ACTIVE || vendor.status === 'active' || vendor.status === 'verified'),
                    trustBadge: Boolean(vendor.trustBadge && vendor.trustBadge !== 'none'),
                    category: hasCategory,
                    bankDetails: hasBankDetails,
                    documents: hasDocuments,
                    packages,
                    packageSummary,
                    bookingStats,
                    closurePeriods,
                    rating,
                    disputes,
                    onboarding,
                    payoutSetup,
                    unreadNotifications: Number(unreadCount) || 0
                };
            }

            const responsePayload = {
                isVerified: Boolean(user.isVerified),
                status: Boolean(user.status === STATUS.ACTIVE),
                vendor: vendorData
            };

            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.VENDOR.FETCHED, responsePayload);
        } catch (error) {
            getLogger().error({ err: error }, 'Failed to fetch vendor business profile');
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }
}

const profileController = new ProfileController();
export default profileController;
