// Centralized Business NAP & Operational Delivery Policy Source of Truth (Backend)
// Shared by deliveryService.js, seoService.js, and storefront API responses.

const { SERVICEABLE_PINCODES } = require('../data/serviceablePincodes');

const BUSINESS_NAP = Object.freeze({
  name: 'Spring Blossoms Florist',
  shortName: 'SBFlorist',
  tagline: 'A Reason to Express',
  foundingDate: '2006-07',
  website: 'https://sbflorist.in',
  streetAddress:
    'Pillar Number 32, Najam Centre, A/B, Door No. 12-2, 786, Rethi Bowli Road, Mehdipatnam',
  addressLocality: 'Hyderabad',
  addressRegion: 'Telangana',
  postalCode: '500006',
  addressCountry: 'IN',
  fullAddress:
    'Pillar Number 32, Najam Centre, A/B, Door No. 12-2, 786, Rethi Bowli Road, Mehdipatnam, Hyderabad, Telangana 500006',
  phoneDisplay: '+91 99496 83222',
  phoneE164: '+919949683222',
  email: 'contact@sbflorist.in',
  hoursDisplay: 'Monday – Sunday, 8:00 AM – 11:00 PM IST',
  opens: '08:00',
  closes: '23:00',
});

const DEFAULT_DELIVERY_SLOTS = Object.freeze([
  {
    id: 'same_day',
    label: 'Same-Day Standard',
    time: '9:00 AM - 9:00 PM',
    extraCharge: 150,
    cutoffHour: 18,
    enabled: true,
    description: 'Delivered anytime between 9 AM & 9 PM (order before 6:00 PM IST)',
  },
  {
    id: 'morning',
    label: 'Morning',
    time: '9:00 AM - 12:00 PM',
    extraCharge: 150,
    cutoffHour: 9,
    enabled: true,
    description: 'Fresh morning hand-delivery',
  },
  {
    id: 'afternoon',
    label: 'Afternoon',
    time: '1:00 PM - 4:00 PM',
    extraCharge: 150,
    cutoffHour: 13,
    enabled: true,
    description: 'Guaranteed afternoon window',
  },
  {
    id: 'evening',
    label: 'Evening',
    time: '5:00 PM - 8:00 PM',
    extraCharge: 150,
    cutoffHour: 17,
    enabled: true,
    description: 'Popular evening celebration slot',
  },
  {
    id: 'midnight',
    label: 'Midnight Express',
    time: '10:00 PM - 12:00 AM',
    extraCharge: 300,
    cutoffHour: 20,
    enabled: true,
    description: 'Surprise midnight doorstep delivery (order before 8:00 PM IST)',
  },
]);

const DELIVERY_POLICY = Object.freeze({
  serviceAreaLabel: 'Hyderabad and Secunderabad, Telangana',
  serviceCities: ['Hyderabad', 'Secunderabad'],
  serviceablePincodesCount: SERVICEABLE_PINCODES.length,
  sameDayCutoffTime: '6:00 PM IST',
  sameDayCutoffHour: 18,
  midnightCutoffTime: '8:00 PM IST',
  midnightCutoffHour: 20,
  standardWindow: '9:00 AM – 9:00 PM IST',
  midnightWindow: '10:00 PM – 12:00 AM IST',
  standardAndFixedFeeInr: 150,
  midnightFeeInr: 300,
  firstOrderFree: true,
});

module.exports = {
  BUSINESS_NAP,
  DEFAULT_DELIVERY_SLOTS,
  DELIVERY_POLICY,
};
