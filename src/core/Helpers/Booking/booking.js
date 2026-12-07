import { randomBytes } from 'crypto';
import mongoose from "mongoose";
import AppError from "@/core/Helpers/AppError.js";
import { getUserById, getCategoriesBy, getBy } from "@/core/Helpers/queryHelpers.js";
import InventoryService from "@/core/Services/Traveller/InventoryService.js";
import MasterService from "@/core/Services/MasterService.js";
import Booking from "@/core/Models/Booking.js";
import Coupon from "@/core/Models/Coupon.js";
import VendorClosure from "@/core/Models/VendorClosure.js";
import { bookingPayload } from "@/core/Helpers/bookingHelper.js";
import NotificationService from "@/core/Services/General/NotificationService.js";
import { getAppConfig } from "@/core/Lib/appConfig.js";
import { Package } from "@/core/Models/index.js";
import { schemaKey } from '@/core/Helpers/Package/shared.js';
import { getLogger } from '@/core/Lib/logger.js';
import { RESPONSE_MESSAGES, BOOKING_STATUS, PAYMENT_STATUS } from "@/core/Constants/index.js";

const generateBookingCode = () => `TD-${new Date().toISOString().split('T')[0].replace(/-/g, '')}-${randomBytes(4).toString('hex').toUpperCase()}`;

const toCent = (num) => Math.round((Number(num) + Number.EPSILON) * 100) / 100;

const resolveCouponDiscount = async (rawCode, taxableAmount, session) => {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return { appliedCouponCode: null, appliedCouponAmount: 0 };
    const coupon = await getBy(Coupon, { code }, '', null, { session });
    if (!coupon || coupon.isActive === false) throw AppError.badRequest("Invalid or inactive coupon code.");
    if (coupon.expiryDate && new Date(coupon.expiryDate) < new Date()) throw AppError.badRequest("This coupon has expired.");
    if (coupon.usageLimit > 0 && (coupon.usedCount || 0) >= coupon.usageLimit) throw AppError.badRequest("Coupon usage limit has been reached.");
    if (coupon.minOrderAmount > 0 && taxableAmount < coupon.minOrderAmount) throw AppError.badRequest(`Minimum order amount of ₹${coupon.minOrderAmount} is required for this coupon.`);
    let rawDiscount = coupon.discountType === 'percentage' ? taxableAmount * ((Number(coupon.value) || 0) / 100) : (Number(coupon.value) || 0);
    if (coupon.maxDiscount > 0) rawDiscount = Math.min(rawDiscount, coupon.maxDiscount);
    const appliedCouponAmount = toCent(Math.min(taxableAmount, Math.max(0, rawDiscount)));
    return { appliedCouponCode: coupon.code, appliedCouponAmount };
};

export const initiateBooking = async ({ userId, body = {}, itemId }) => {
    if (!itemId || !mongoose.Types.ObjectId.isValid(itemId)) throw AppError.notFound(RESPONSE_MESSAGES.PACKAGE.NOT_FOUND);
    const targetItemId = new mongoose.Types.ObjectId(itemId);

    const checkInDate = new Date(body.startDate);
    const checkOutDate = new Date(body.endDate);
    if (isNaN(checkInDate.getTime()) || isNaN(checkOutDate.getTime())) throw AppError.badRequest("Invalid startDate or endDate format. Use YYYY-MM-DD.");

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (checkInDate < today) throw AppError.badRequest("Check-in date cannot be in the past.");
    if (checkOutDate < checkInDate) throw AppError.badRequest("Check-out date must be after check-in date.");

    const adultsCount = Number(body.adults ?? 1);
    const childrenCount = Number(body.children ?? 0);
    const requestedUnits = Number(body.units ?? 1);
    const isSelfIncluded = body.includeMe ?? true;
    const guestDetails = body.guestDetails ?? [];

    const session = await mongoose.startSession();
    let finalResponse;

    try {
        await session.withTransaction(async () => {
            const [categories, config] = await Promise.all([
                getCategoriesBy({ isActive: true }),
                getAppConfig()
            ]);

            if (!Array.isArray(categories) || categories.length === 0) throw AppError.notFound(RESPONSE_MESSAGES.PACKAGE.NOT_FOUND);
            const processing_fee = config?.tax?.service_tax ?? 2.5;

            const categoryKeys = categories.map(cat => ({ cat, key: schemaKey(cat.name) })).filter(({ key }) => Boolean(key));
            if (categoryKeys.length === 0) throw AppError.notFound(RESPONSE_MESSAGES.PACKAGE.NOT_FOUND);
            const orConditions = categoryKeys.map(({ key }) => ({ [`${key}._id`]: targetItemId }));
            const pipeline = [
                {
                    $match: {
                        $and: [
                            { $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }] },
                            { $or: orConditions }
                        ]
                    }
                },
                { $limit: 1 },
                {
                    $project: {
                        vendor: 1,
                        items: {
                            $concatArrays: categoryKeys.map(({ cat: { _id, name, slug }, key }) => ({
                                $map: {
                                    input: { $ifNull: [`$${key}`, []] },
                                    as: "item",
                                    in: {
                                        $mergeObjects: [
                                            "$$item",
                                            {
                                                category_name: name,
                                                category_slug: slug,
                                                category_id: { $toString: _id }
                                            }
                                        ]
                                    }
                                }
                            }))
                        },
                    }
                },
                { $unwind: "$items" },
                {
                    $match: {
                        "items._id": targetItemId,
                        "items.isActive": true,
                        $or: [
                            { "items.deletedAt": null },
                            { "items.deletedAt": { $exists: false } }
                        ]
                    }
                },
                { $limit: 1 },
                {
                    $lookup: {
                        from: 'vendors',
                        localField: 'vendor',
                        foreignField: '_id',
                        pipeline: [
                            { $match: MasterService.getVendorActiveMatchCriteria() },
                            { $limit: 1 },
                            {
                                $project: {
                                    _id: 1,
                                    businessName: 1,
                                    ownerName: 1,
                                    isOperating: 1,
                                    isApproved: 1,
                                    bankDetails: 1
                                }
                            }
                        ],
                        as: 'vendorDoc'
                    }
                },
                { $unwind: "$vendorDoc" },
                {
                    $project: {
                        _id: 0,
                        catalog_id: { $toString: "$_id" },
                        category_id: "$items.category_id",
                        category_slug: "$items.category_slug",
                        category_name: "$items.category_name",
                        item: {
                            id: { $toString: "$items._id" },
                            title: "$items.title",
                            photo: {
                                $ifNull: [
                                    { $arrayElemAt: ["$items.photos.url", 0] },
                                    { $arrayElemAt: ["$items.photos", 0] }
                                ]
                            },
                            pricing: {
                                $mergeObjects: [
                                    { $ifNull: ["$items.pricing", {}] },
                                    { processing_fee }
                                ]
                            },
                            isActive: "$items.isActive"
                        },
                        business: {
                            id: { $toString: "$vendorDoc._id" },
                            businessName: "$vendorDoc.businessName",
                            ownerName: "$vendorDoc.ownerName",
                            isOperating: "$vendorDoc.isOperating",
                            isApproved: "$vendorDoc.isApproved",
                            bankDetails: "$vendorDoc.bankDetails"
                        }
                    }
                }
            ];

            const [result] = await Package.aggregate(pipeline).session(session);
            if (!result || !result.item) throw AppError.notFound(RESPONSE_MESSAGES.PACKAGE.NOT_FOUND);

            const businessDetails = result.business;

            const [isOperational, isCategoryVerified, overlappingClosure, travellerProfile] = await Promise.all([
                MasterService.isVendorOperational(businessDetails.id),
                MasterService.isCategoryVerified(businessDetails.id, result.category_slug),
                getBy(VendorClosure, { vendor: businessDetails.id, isActive: true, startDate: { $lte: checkOutDate }, endDate: { $gte: checkInDate } }, '_id', null, { session }),
                getUserById(userId, '', null, { session })
            ]);

            if (!isOperational || overlappingClosure) throw AppError.badRequest("This vendor is currently closed or unavailable for the selected dates.");
            if (!isCategoryVerified) throw AppError.badRequest("This package category is currently unavailable for booking.");
            if (!travellerProfile) throw AppError.notFound(RESPONSE_MESSAGES.USER.NOT_FOUND);

            const category = schemaKey(result.category_name);
            const itemDetails = result.item;
            console.log('Item Details', itemDetails);
            console.log('Category Slug', result.category_slug);
            const pricingRules = itemDetails.pricing || {};
            const bankDetails = businessDetails.bankDetails;

            const itemBaseprice = Number(pricingRules.basePrice) || 0;

            let itemGST = 0;
            if (pricingRules.gst !== undefined && pricingRules.gst !== null && pricingRules.gst !== '') {
                itemGST = parseFloat(pricingRules.gst);
            } else {
                const taxSlug = (result.category_slug || '').replace(/-/g, '_');
                const taxKey = `tax_${taxSlug}`;
                itemGST = parseFloat(config?.tax?.[taxKey] ?? config?.tax?.gst ?? 0);
            }

            let itemServiceTax = 0;
            if (pricingRules.serviceTax !== undefined && pricingRules.serviceTax !== null && pricingRules.serviceTax !== '') {
                itemServiceTax = parseFloat(pricingRules.serviceTax);
            } else {
                itemServiceTax = parseFloat(config?.tax?.service_tax || 0);
            }

            const timeDiff = checkOutDate.getTime() - checkInDate.getTime();
            const rawDiffDays = Math.round(timeDiff / (1000 * 60 * 60 * 24));
            const totalNights = Math.max(1, rawDiffDays);
            const totalDays = Math.max(1, rawDiffDays + 1);

            const STAY_CATEGORIES = ['homestay', 'hotel', 'camping'];
            const ACTIVITY_CATEGORIES = ['trekking', 'rafting', 'bungeeJumping'];
            const RENTAL_CATEGORIES = ['vehicleRental', 'customTrip'];
            const PACKAGE_UNIT_CATEGORIES = ['homestay', 'chardhamTour'];

            if (STAY_CATEGORIES.includes(category) && checkOutDate <= checkInDate) throw AppError.badRequest("Check-out date must be after check-in date.");

            const childRate = Number(pricingRules.childPrice) || 0;
            const maxChildrenPerUnit = parseInt(pricingRules.maxChildren, 10) || 0;
            const configuredMaxAdults = parseInt(pricingRules.maxAdults, 10) || 0;
            const duration = STAY_CATEGORIES.includes(category) ? totalNights : totalDays;

            let requiredUnits;
            let calculatedSubTotal;

            if (ACTIVITY_CATEGORIES.includes(category)) {
                const chargeableChildren = Math.max(0, childrenCount - maxChildrenPerUnit);
                calculatedSubTotal = ((itemBaseprice * adultsCount) + (childRate * chargeableChildren)) * totalDays;
                requiredUnits = adultsCount + childrenCount;
            } else if (PACKAGE_UNIT_CATEGORIES.includes(category)) {
                requiredUnits = 1;
                const extraAdults = configuredMaxAdults > 0 ? Math.max(0, adultsCount - configuredMaxAdults) : 0;
                const extraAdultRate = Number(pricingRules.extraBedPrice) > 0
                    ? Number(pricingRules.extraBedPrice)
                    : (configuredMaxAdults > 0 ? itemBaseprice / configuredMaxAdults : 0);
                const chargeableChildren = Math.max(0, childrenCount - maxChildrenPerUnit);
                calculatedSubTotal = (itemBaseprice + (extraAdultRate * extraAdults) + (childRate * chargeableChildren)) * duration;
            } else {
                if (STAY_CATEGORIES.includes(category) || RENTAL_CATEGORIES.includes(category)) {
                    const maxCapacityPerUnit = configuredMaxAdults > 0 ? configuredMaxAdults : 2;
                    requiredUnits = Math.max(requestedUnits, Math.ceil(adultsCount / maxCapacityPerUnit));
                } else {
                    requiredUnits = configuredMaxAdults > 0
                        ? Math.max(requestedUnits, Math.ceil(adultsCount / configuredMaxAdults))
                        : requestedUnits;
                }

                const chargeableChildren = Math.max(0, childrenCount - (maxChildrenPerUnit * requiredUnits));
                calculatedSubTotal = ((itemBaseprice * requiredUnits) + (childRate * chargeableChildren)) * duration;
            }

            calculatedSubTotal = toCent(calculatedSubTotal);
            const discountType = pricingRules.discountType;
            let discountAmount = 0;
            if (discountType === "percentage") {
                discountAmount = calculatedSubTotal * ((Number(pricingRules.discount) || 0) / 100);
            } else if (discountType === "flat") {
                discountAmount = Number(pricingRules.discount) || 0;
            }

            const appliedDiscount = toCent(discountAmount);
            const taxableAmount = Math.max(0, toCent(calculatedSubTotal - appliedDiscount));

            const { appliedCouponCode, appliedCouponAmount } = await resolveCouponDiscount(
                body.coupon_code,
                taxableAmount,
                session
            );

            const postCouponTaxable = Math.max(0, toCent(taxableAmount - appliedCouponAmount));

            let tax = 0;
            if (itemGST) tax = postCouponTaxable * (itemGST / 100);
            const calculatedTax = toCent(tax);

            let serviceFee = 0;
            if (itemServiceTax) {
                const baseServiceFee = postCouponTaxable * (itemServiceTax / 100);
                const gstOnServiceFee = baseServiceFee * ((config?.tax?.gst || 18) / 100);
                serviceFee = baseServiceFee + gstOnServiceFee;
            }
            const appliedServiceFee = toCent(serviceFee);

            const baseAmount = itemBaseprice || 0;
            const appliedTaxRate = itemGST || 0;
            const grandTotal = Math.max(0, toCent(postCouponTaxable + calculatedTax + appliedServiceFee));

            // Inventory check
            const availabilityStatus = await InventoryService.checkAvailabilityRange(
                businessDetails.id,
                itemId,
                category,
                checkInDate,
                checkOutDate,
                requiredUnits,
                session
            );
            if (!availabilityStatus.available) throw AppError.badRequest(RESPONSE_MESSAGES.BOOKING.SLOTS_NOT_AVAILABLE);

            let newBooking;
            let attempts = 0;
            const maxAttempts = 3;
            const HOLD_DURATION_MINUTES = 15;
            const bookingExpiresAt = new Date(Date.now() + HOLD_DURATION_MINUTES * 60 * 1000);

            while (attempts < maxAttempts) {
                try {
                    const bookingCode = generateBookingCode();
                    const [createdBooking] = await Booking.create([{
                        bookingCode,
                        user: userId,
                        vendor: businessDetails.id,
                        package: result.catalog_id,
                        item: {
                            itemId: itemDetails.id,
                            itemType: result.category_slug,
                            title: itemDetails.title,
                            url: itemDetails.photo
                        },
                        traveller: {
                            name: travellerProfile.name,
                            phone: travellerProfile.phone,
                            email: travellerProfile.email
                        },
                        startDate: checkInDate,
                        endDate: checkOutDate,
                        occupancy: {
                            adults: adultsCount,
                            children: childrenCount,
                            includeMe: isSelfIncluded,
                            guestDetails,
                            units: requiredUnits
                        },
                        pricing: {
                            basePrice: baseAmount,
                            subTotal: calculatedSubTotal,
                            discount: appliedDiscount,
                            coupon: appliedCouponCode,
                            couponAmount: appliedCouponAmount,
                            taxRate: appliedTaxRate,
                            serviceFee: appliedServiceFee,
                            tax: calculatedTax,
                            total: grandTotal
                        },
                        payout: {
                            amount: 0,
                            bankDetails: {
                                accountHolderName: bankDetails?.accountHolderName || null,
                                accountNumber: bankDetails?.accountNumber || null,
                                ifscCode: bankDetails?.ifscCode || null,
                                bankName: bankDetails?.bankName || null,
                                razorpayContactId: bankDetails?.razorpayContactId || null,
                                razorpayFundAccountId: bankDetails?.razorpayFundAccountId || null
                            },
                            businessName: businessDetails.businessName,
                            ownerName: businessDetails.ownerName
                        },
                        status: BOOKING_STATUS.PENDING,
                        paymentStatus: PAYMENT_STATUS.UNPAID,
                        expiresAt: bookingExpiresAt,
                        timeline: [{
                            status: 'Booking Initiated',
                            remarks: `Booking record ${bookingCode} created for ${requiredUnits} units. Awaiting payment.`,
                            actor: userId
                        }]
                    }], { session });

                    newBooking = createdBooking;
                    break;
                } catch (err) {
                    if (err.code === 11000 && err.message.includes('bookingCode')) {
                        attempts++;
                        if (attempts >= maxAttempts) {
                            throw AppError.internal('Unable to generate a unique booking code. Please try again.');
                        }
                    } else {
                        throw err;
                    }
                }
            }

            const finalCheck = await InventoryService.checkAvailabilityRange(
                businessDetails.id,
                itemId,
                category,
                checkInDate,
                checkOutDate,
                requiredUnits,
                session,
                newBooking._id
            );
            if (!finalCheck.available) throw AppError.conflict(`Inventory Conflict: Slots became unavailable.`);

            const bookingObj = newBooking.toObject ? newBooking.toObject() : newBooking;
            bookingObj.user = travellerProfile;
            bookingObj.vendor = businessDetails;
            finalResponse = {
                payload: bookingPayload(bookingObj),
                bookingId: newBooking._id
            };
        });

        // Trigger side effect notification only after transaction commits successfully
        if (finalResponse?.bookingId) Promise.resolve(NotificationService.notifyBookingStatus(finalResponse.bookingId, 'created')).catch(err => getLogger().error({ err, bookingId: finalResponse.bookingId }, 'Failed to dispatch booking created notification'));
        return finalResponse?.payload;
    } catch (error) {
        throw (error instanceof AppError ? error : AppError.badRequest(error.message || 'Booking failed'));
    } finally {
        if (session) session.endSession();
    }
};

export default { initiateBooking };
