import User from '@/core/Models/User.js';
import { BaseAuthService, UserAuthService } from '@/core/Services/Auth/index.js';
import { HTTP_STATUS, RESPONSE_MESSAGES, STATUS, BOOKING_STATUS, PAYMENT_STATUS, PAYOUT_STATUS, VERIFICATION_STATUS, VENDOR_PROFILE_TYPES } from '@/core/Constants/index.js';
import { uploadToCloudinary } from '@/core/Helpers/cloudinary.js';
import { getBusinessById, getBusinessByUserId, getPackageBy, getUserById, getVendorDocumentsBy, updateById, itemsFormate, transformAuthResponse, userAuthResponse, itemBusinessPayload, getBookingsBy, getReviewsBy, getDisputesBy, getCategoryDocumentsBy } from '@/core/Helpers/index.js';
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
                await CacheService.del(`user:profile:check:${req.user.id}`);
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
            const cacheKey = `user:profile:check:${userId}`;
            const cached = await CacheService.get(cacheKey);
            if (cached) return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.VENDOR.FETCHED, cached);

            const packageCategories = ['homestay', 'hotel', 'camping', 'trekking', 'rafting', 'bungeeJumping', 'vehicleRental', 'chardhamTour', 'customTrip'];
            const packageProjection = packageCategories.map(k => `${k}._id ${k}.isActive`).join(' ');

            const [user, business, unreadCount] = await Promise.all([
                getUserById(userId, 'isVerified status isVendorVerified termsAccepted'),
                getBusinessByUserId(userId, 'profileType isOperating isApproved status trustBadge category bankDetails documents personalPanCard personalNumber businessNumber businessRegistration gstNumber profileImage businessAbout address businessName ownerName rating', null),
                NotificationService.getUnreadCount(userId).catch(() => 0)
            ]);
            let vendorData = null;

            if (business) {
                const businessId = business._id.toString();
                const categorySlugs = (business.category || []).map(c => c.slug).filter(Boolean);

                const [pkg, categoryDocuments, categoryRequirements, bookings, reviews, disputesList] = await Promise.all([
                    getPackageBy({ vendor: businessId, deletedAt: null }, packageProjection),
                    getVendorDocumentsBy({ vendor: businessId }, 'category_slug document_slug url issue_date expiry_date status rejection_reason'),
                    categorySlugs.length ? getCategoryDocumentsBy({ category_slug: { $in: categorySlugs }, isActive: true }, 'name slug category_slug isMandatory') : [],
                    getBookingsBy({ vendor: businessId }, 'status startDate endDate paymentStatus pricing.total payout.amount payout.status verification.endVerifiedAt'),
                    getReviewsBy({ vendor: businessId, isVisible: true }, 'rating'),
                    getDisputesBy({ vendor: businessId }, 'status')
                ]);

                const now = new Date();
                const startOfToday = new Date();
                startOfToday.setHours(0, 0, 0, 0);
                const endOfToday = new Date();
                endOfToday.setHours(23, 59, 59, 999);
                const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);

                const booking_stats = {
                    total_bookings: bookings.length,
                    today_bookings: 0,
                    ongoing_bookings: 0,
                    pending_bookings: 0,
                    cancelled_bookings: 0,
                    confirmed_bookings: 0,
                    completed_bookings: 0,
                    total_revenue: 0,
                    withdrawn_amount: 0,
                    pending_amount: 0,
                    earnings: 0
                };

                for (const b of bookings) {
                    const { status, paymentStatus } = b;
                    const total = b.pricing?.total || 0;
                    const payoutBase = b.payout?.amount > 0 ? b.payout.amount : total;
                    const isPaid = paymentStatus === PAYMENT_STATUS.PAID;
                    const isPayoutPaid = b.payout?.status === PAYOUT_STATUS.PAID;
                    const startDate = b.startDate && new Date(b.startDate);
                    const endDate = b.endDate && new Date(b.endDate);
                    const endVerifiedAt = b.verification?.endVerifiedAt && new Date(b.verification.endVerifiedAt);

                    if (status === BOOKING_STATUS.CONFIRMED) booking_stats.confirmed_bookings += 1;
                    else if (status === BOOKING_STATUS.CANCELLED) booking_stats.cancelled_bookings += 1;
                    else if (status === BOOKING_STATUS.COMPLETED) booking_stats.completed_bookings += 1;
                    else if (status === BOOKING_STATUS.PENDING) booking_stats.pending_bookings += 1;
                    else if (status === BOOKING_STATUS.ONGOING) booking_stats.ongoing_bookings += 1;

                    if (startDate >= startOfToday && startDate <= endOfToday && (status === BOOKING_STATUS.CONFIRMED || status === BOOKING_STATUS.ONGOING)) booking_stats.today_bookings += 1;
                    if (isPaid) booking_stats.total_revenue += total;
                    if (status === BOOKING_STATUS.COMPLETED) booking_stats.earnings += total;

                    const passedSettlementWindow = (endDate && endDate <= threeDaysAgo) || (endVerifiedAt && endVerifiedAt <= threeDaysAgo);
                    if (status === BOOKING_STATUS.COMPLETED && !isPayoutPaid && passedSettlementWindow) booking_stats.withdrawn_amount += payoutBase * 0.882;

                    const isPendingCompleted = status === BOOKING_STATUS.COMPLETED && endDate > threeDaysAgo;
                    const isPendingActive = isPaid && [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.ONGOING, BOOKING_STATUS.PENDING].includes(status);
                    if (!isPayoutPaid && (isPendingCompleted || isPendingActive)) booking_stats.pending_amount += payoutBase * 0.882;
                }

                booking_stats.total_revenue = Math.round(booking_stats.total_revenue * 100) / 100;
                booking_stats.withdrawn_amount = Math.round(booking_stats.withdrawn_amount * 100) / 100;
                booking_stats.pending_amount = Math.round(booking_stats.pending_amount * 100) / 100;
                booking_stats.earnings = Math.round(booking_stats.earnings * 100) / 100;

                const closures = business.closurePeriods || [];
                const isOnClosure = closures.some(c => c.isActive !== false && new Date(c.startDate) <= now && new Date(c.endDate) >= now);

                const closure_periods = closures.map(c => ({
                    startDate: new Date(c.startDate).toISOString().split('T')[0],
                    endDate: new Date(c.endDate).toISOString().split('T')[0],
                    reason: c.reason
                }));

                const packages = {};
                let total_items = 0;
                let active_items = 0;

                for (const key of packageCategories) {
                    const items = pkg?.[key] || [];
                    packages[key] = items.length > 0;
                    total_items += items.length;
                    active_items += items.filter(item => item.isActive !== false).length;
                }

                const ratingSum = reviews.reduce((sum, r) => sum + r.rating, 0);
                const rating = {
                    average: reviews.length > 0 ? Math.round((ratingSum / reviews.length) * 10) / 10 : 0,
                    count: reviews.length
                };

                const disputes = disputesList.reduce((acc, d) => {
                    if (d.status === 'open' || d.status === 'investigating') acc.open += 1;
                    else if (d.status === 'resolved_refunded' || d.status === 'resolved_rejected') acc.resolved += 1;
                    return acc;
                }, { open: 0, resolved: 0 });

                const formatDocLabel = (slug) => slug.replace(/([A-Z])/g, ' $1').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).trim();
                const normalizeStatus = (s) => (s === 'approved' ? 'verified' : s);

                const business_document_list = [];
                for (const [key, value] of Object.entries(business.documents || {})) {
                    const label = formatDocLabel(key);
                    const entries = Array.isArray(value) ? value : [value];
                    for (const doc of entries) {
                        if (doc?.url) {
                            business_document_list.push({
                                document_name: label,
                                status: normalizeStatus(doc.status),
                                url: doc.url,
                                reject_reason: doc.reason || null
                            });
                        }
                    }
                }

                let hasAllMandatoryCategoryDocsVerified = true;
                const category_document = (business.category || []).map(cat => {
                    const reqDocs = categoryRequirements.filter(r => r.category_slug === cat.slug);
                    const catDocs = categoryDocuments.filter(d => d.category_slug === cat.slug);

                    const documents = reqDocs.map(reqDoc => {
                        const uploaded = catDocs.find(d => d.document_slug === reqDoc.slug);
                        const isExpired = Boolean(uploaded?.expiry_date && new Date(uploaded.expiry_date) < now);
                        const docStatus = uploaded ? (isExpired ? 'expired' : normalizeStatus(uploaded.status)) : 'not_uploaded';
                        if (reqDoc.isMandatory && docStatus !== VERIFICATION_STATUS.VERIFIED) hasAllMandatoryCategoryDocsVerified = false;
                        return {
                            document_name: reqDoc.name,
                            is_mandatory: Boolean(reqDoc.isMandatory),
                            status: docStatus,
                            url: uploaded?.url || null,
                            issue_date: uploaded?.issue_date || null,
                            expiry_date: uploaded?.expiry_date || null,
                            reject_reason: uploaded?.rejection_reason || null
                        };
                    });
                    for (const uploaded of catDocs) {
                        if (!reqDocs.some(r => r.slug === uploaded.document_slug)) {
                            const isExpired = Boolean(uploaded.expiry_date && new Date(uploaded.expiry_date) < now);
                            documents.push({
                                document_name: formatDocLabel(uploaded.document_slug),
                                is_mandatory: false,
                                status: isExpired ? 'expired' : normalizeStatus(uploaded.status),
                                url: uploaded.url,
                                issue_date: uploaded.issue_date || null,
                                expiry_date: uploaded.expiry_date || null,
                                reject_reason: uploaded.rejection_reason || null
                            });
                        }
                    }

                    let document_status = 'not_uploaded';
                    if (documents.some(d => d.status === VERIFICATION_STATUS.REJECTED)) document_status = VERIFICATION_STATUS.REJECTED;
                    else if (documents.some(d => d.status === 'expired')) document_status = 'expired';
                    else if (documents.some(d => d.status === VERIFICATION_STATUS.PENDING)) document_status = VERIFICATION_STATUS.PENDING;
                    else if (documents.length && documents.every(d => d.status === VERIFICATION_STATUS.VERIFIED)) document_status = VERIFICATION_STATUS.VERIFIED;
                    else if (documents.some(d => d.status === VERIFICATION_STATUS.VERIFIED)) document_status = VERIFICATION_STATUS.PENDING;

                    return {
                        category_name: cat.name,
                        category_slug: cat.slug,
                        document_status,
                        documents
                    };
                });

                const docs = business.documents || {};
                const isBusinessProfile = business.profileType === VENDOR_PROFILE_TYPES.BUSINESS;

                const isPanUploaded = Boolean(docs.panCard?.url);
                const isPanVerified = isPanUploaded && docs.panCard.status === VERIFICATION_STATUS.VERIFIED;

                const aadharDocs = docs.aadharCard || [];
                const isAadharUploaded = aadharDocs.length === 2 && aadharDocs.every(d => Boolean(d?.url));
                const isAadharVerified = isAadharUploaded && aadharDocs.every(d => d.status === VERIFICATION_STATUS.VERIFIED);

                const isBizRegUploaded = !isBusinessProfile || Boolean(docs.businessRegistration?.url);
                const isBizRegVerified = !isBusinessProfile || (Boolean(docs.businessRegistration?.url) && docs.businessRegistration.status === VERIFICATION_STATUS.VERIFIED);
                const isGstVerified = !docs.gstRegistration?.url || docs.gstRegistration.status === VERIFICATION_STATUS.VERIFIED;

                const business_document = Boolean(isPanVerified && isAadharVerified && isBizRegVerified && isGstVerified);
                const hasDocuments = Boolean((isPanUploaded && isAadharUploaded && isBizRegUploaded) || categoryDocuments.length > 0);
                const hasBasicInfo = Boolean(business.ownerName && (!isBusinessProfile || business.businessName) && (business.businessNumber || business.personalNumber));
                const hasAddress = Boolean((business.address?.addressLine1 || business.address?.city) && business.address?.state && business.address?.pincode);
                const hasCategory = Boolean(business.category?.length);
                const bank_details = Boolean(
                    business.bankDetails?.accountHolderName &&
                    business.bankDetails?.accountNumber &&
                    business.bankDetails?.ifscCode &&
                    business.bankDetails?.bankName
                );
                const hasPackages = active_items > 0;
                const isBusinessActive = business.status === STATUS.ACTIVE;

                const checklist = [hasBasicInfo, hasAddress, hasCategory, hasDocuments, bank_details, hasPackages];
                const profileCompletion = Math.round((checklist.filter(Boolean).length / checklist.length) * 100);

                const isFundAccountLinked = Boolean(business.bankDetails?.razorpayFundAccountId);
                const hasCancelledCheque = Boolean(business.bankDetails?.cancelledCheque?.url);

                vendorData = {
                    status: isBusinessActive,
                    isApproved: Boolean(business.isApproved),
                    isOperating: Boolean(business.isOperating),
                    isOnClosure,
                    trustBadge: Boolean(business.trustBadge && business.trustBadge !== 'none'),
                    category: hasCategory,
                    bank_details,
                    bank_details_setup: {
                        isFundAccountLinked,
                        hasCancelledCheque,
                        cancelled_cheque_status: hasCancelledCheque ? normalizeStatus(business.bankDetails.cancelledCheque.status) : 'not_uploaded'
                    },
                    business_document,
                    business_document_list,
                    category_document,
                    packages,
                    package_summary: {
                        total_items,
                        active_items
                    },
                    booking_stats,
                    closure_periods,
                    rating,
                    disputes,
                    onboarding: {
                        profileCompletion,
                        isReadyToAcceptBookings: Boolean(
                            user.isVerified &&
                            user.status === STATUS.ACTIVE &&
                            business.isOperating &&
                            business.isApproved &&
                            isBusinessActive &&
                            !isOnClosure &&
                            business_document &&
                            hasAllMandatoryCategoryDocsVerified &&
                            bank_details &&
                            hasPackages
                        ),
                        steps: {
                            basicInfo: hasBasicInfo,
                            address: hasAddress,
                            category: hasCategory,
                            documents: hasDocuments,
                            bankDetails: bank_details,
                            packages: hasPackages
                        }
                    },
                    payoutSetup: {
                        isFundAccountLinked,
                        hasCancelledCheque
                    },
                    unreadNotifications: unreadCount
                };
            }

            const responsePayload = {
                isVerified: Boolean(user.isVerified),
                isVendorVerified: Boolean(user.isVendorVerified),
                termsAccepted: Boolean(user.termsAccepted),
                status: user.status === STATUS.ACTIVE,
                vendor: vendorData
            };
            await CacheService.set(cacheKey, responsePayload, 60);
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.VENDOR.FETCHED, responsePayload);
        } catch (error) {
            getLogger().error({ err: error }, 'Failed to fetch vendor business profile');
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }
}

const profileController = new ProfileController();
export default profileController;
