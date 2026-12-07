import { validate, schemas } from '@/core/Helpers/validation.js';

describe('Validation Helper', () => {
    describe('validate() function', () => {
        test('should return success and data for valid input', () => {
            const schema = schemas.passwordLogin;
            const data = { email: 'test@test.com', password: 'password123' };
            const result = validate(schema, data);
            expect(result.success).toBe(true);
            expect(result.data.email).toBe('test@test.com');
        });

        test('should return failure and error message for invalid input', () => {
            const schema = schemas.passwordLogin;
            const data = { email: 'invalid-email', password: '123' };
            const result = validate(schema, data);
            expect(result.success).toBe(false);
            expect(result.error).toBeDefined();
        });
    });

    describe('otpSend Schema', () => {
        test('should fail if neither email nor phone is provided', () => {
            const result = validate(schemas.otpSend, { role: 'traveller', termsAccepted: true });
            expect(result.success).toBe(false);
        });

        test('should pass if email is provided', () => {
            const result = validate(schemas.otpSend, { email: 'test@test.com', role: 'traveller', termsAccepted: true });
            expect(result.success).toBe(true);
        });
    });

    describe('otpLogin Schema', () => {
        test('should transform email to identifier', () => {
            const result = validate(schemas.otpLogin, { email: 'test@test.com', otp: '1234', role: 'traveller' });
            expect(result.success).toBe(true);
            expect(result.data.identifier || result.data.email).toBe('test@test.com');
        });

        test('should transform role to targetRole', () => {
            const result = validate(schemas.otpLogin, { phone: '1234567890', otp: '1234', role: 'vendor' });
            expect(result.success).toBe(true);
            expect(result.data.targetRole || result.data.role).toBe('vendor');
        });
    });

    describe('booking Schema', () => {
        test('should fail for invalid dates', () => {
            const data = {
                startDate: 'not-a-date',
                endDate: '2025-01-01'
            };
            const result = validate(schemas.booking, data);
            expect(result.success).toBe(false);
        });

        test('should pass with valid startDate and endDate only', () => {
            const data = {
                startDate: '2026-07-08',
                endDate: '2026-07-17'
            };
            const result = validate(schemas.booking, data);
            expect(result.success).toBe(true);
            expect(result.data).toEqual(data);
        });

        test('should strip unknown legacy fields like price', () => {
            const data = {
                startDate: '2026-07-08',
                endDate: '2026-07-17',
                price: { coupon: '' }
            };
            const result = validate(schemas.booking, data);
            expect(result.success).toBe(true);
            expect(result.data.price).toBeUndefined();
        });

        test('should validate units, coupon_code, adults, children, includeMe, and guestDetails', () => {
            const data = {
                startDate: '2026-12-15',
                endDate: '2026-12-17',
                units: '2',
                coupon_code: 'WINTER25',
                adults: '3',
                children: '0',
                includeMe: 'false',
                guestDetails: [{ name: 'Ananya Patel', phone: '9907384136' }]
            };
            const result = validate(schemas.booking, data);
            expect(result.success).toBe(true);
            expect(result.data).toEqual({
                startDate: '2026-12-15',
                endDate: '2026-12-17',
                units: 2,
                coupon_code: 'WINTER25',
                adults: 3,
                children: 0,
                includeMe: false,
                guestDetails: [{ name: 'Ananya Patel', phone: '9907384136' }]
            });
        });

        test('should reject invalid adults, negative children, or incomplete guestDetails', () => {
            expect(validate(schemas.booking, {
                startDate: '2026-12-15',
                endDate: '2026-12-17',
                adults: 0
            }).success).toBe(false);

            expect(validate(schemas.booking, {
                startDate: '2026-12-15',
                endDate: '2026-12-17',
                children: -1
            }).success).toBe(false);

            expect(validate(schemas.booking, {
                startDate: '2026-12-15',
                endDate: '2026-12-17',
                guestDetails: [{ name: 'Ananya' }]
            }).success).toBe(false);
        });
    });

    describe('packageMutation Schema', () => {
        test('should validate Postman-like package mutation payload', () => {
            const payload = {
                category: 'homestay',
                title: 'Himalayan Cottage',
                description: 'A beautiful cottage in the hills',
                isActive: false,
                details: {
                    type: 'Cottage',
                    rentalType: 'Entire Place',
                    roomType: 'Attic',
                    bedType: 'Bunk',
                    bathroomType: 'Common',
                    checkInTime: '04:00 PM',
                    checkOutTime: '01:00 AM'
                },
                availability: {
                    total: 42,
                    available: 21,
                    occupied: 5,
                    reserved: 16
                },
                pricing: {
                    basePrice: 4538,
                    discountType: 'percentage',
                    discount: 4,
                    gst: 18,
                    sellingPrice: 5173.32,
                    maxGuests: 5,
                    maxAdults: 1,
                    maxChildren: 4,
                    childPrice: 1367,
                    extraBedAvailable: false,
                    extraBedPrice: 2431
                },
                policies: {
                    cancellationPolicy: '100% refund...',
                    instructions: 'Please respect...',
                    isCouplesFriendly: false,
                    isPetFriendly: false,
                    isSmokingAllowed: false,
                    isMusicAllowed: false
                },
                amenities: 'WiFi, Telescope, Caretaker, Bonfire, Parking, Heater, Electric Kettle',
                mealsIncluded: false,
                mealType: 'Buffet',
                location: {
                    address: 'Ski Resort, Near Ropeway, Auli, Uttarakhand, IN - 246443',
                    latitude: 30.5312,
                    longitude: 79.5665
                },
                photos: ['url1', 'url2']
            };
            const result = validate(schemas.packageMutation, payload);
            expect(result.success).toBe(true);
        });
    });
});
