// Official Cloudinary editorial photography URLs for Spring Blossoms Florist occasions
// Stored in Cloudinary folder: sbf-occasions/occasion-<slug>.webp

const OCCASION_CLOUDINARY_IMAGES = {
  birthday: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649152/sbf-occasions/occasion-birthday.webp',
  anniversary: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649151/sbf-occasions/occasion-anniversary.webp',
  'love-romance': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649321/sbf-occasions/occasion-love-romance.webp',
  romance: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649321/sbf-occasions/occasion-love-romance.webp',
  wedding: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649161/sbf-occasions/occasion-wedding.webp',
  weddings: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649161/sbf-occasions/occasion-wedding.webp',
  congratulations: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649319/sbf-occasions/occasion-congratulations.webp',
  'thank-you': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649158/sbf-occasions/occasion-thank-you.webp',
  'get-well-soon': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649570/sbf-occasions/occasion-get-well-soon.webp',
  'baby-shower': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649568/sbf-occasions/occasion-baby-shower.webp',
  housewarming: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649565/sbf-occasions/occasion-housewarming.webp',
  sympathy: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649566/sbf-occasions/occasion-sympathy.webp',
  'womens-day': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649163/sbf-occasions/occasion-womens-day.webp',
  'fathers-day': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649561/sbf-occasions/occasion-fathers-day.webp',
  'mothers-day': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649563/sbf-occasions/occasion-mothers-day.webp',
  'friendship-day': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649567/sbf-occasions/occasion-friendship-day.webp',
  'teachers-day': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649571/sbf-occasions/occasion-teachers-day.webp',
  'valentines-day': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649160/sbf-occasions/occasion-valentines-day.webp',
  diwali: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649155/sbf-occasions/occasion-diwali.webp',
  christmas: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649154/sbf-occasions/occasion-christmas.webp',
  'new-year': 'https://res.cloudinary.com/djtrhfqan/image/upload/v1798649157/sbf-occasions/occasion-new-year.webp',
};

const getDefaultOccasionCloudinaryImage = (slug) => {
  const clean = String(slug || '').toLowerCase().trim();
  return OCCASION_CLOUDINARY_IMAGES[clean] || '';
};

/**
 * Idempotently populates Cloudinary thumbnail, banner, and image on any Occasion
 * record in PostgreSQL that does not already have a custom image set.
 * Never overwrites custom images uploaded by admins in /admin/occasions.
 */
const syncOccasionCloudinaryImagesInDb = async () => {
  try {
    const prisma = require('../config/prisma');
    const occasions = await prisma.occasion.findMany({
      select: { id: true, slug: true, image: true, thumbnail: true, banner: true },
    });

    let updated = 0;
    for (const occ of occasions) {
      const url = getDefaultOccasionCloudinaryImage(occ.slug);
      if (!url) continue;

      const patch = {};
      if (!occ.image || !String(occ.image).trim()) patch.image = url;
      if (!occ.thumbnail || !String(occ.thumbnail).trim()) patch.thumbnail = url;
      if (!occ.banner || !String(occ.banner).trim()) patch.banner = url;

      if (Object.keys(patch).length > 0) {
        await prisma.occasion.update({
          where: { id: occ.id },
          data: patch,
        });
        updated += 1;
      }
    }

    if (updated > 0) {
      console.log(`🌸 Synced Cloudinary editorial imagery for ${updated} occasions in PostgreSQL`);
    }
    return { checked: occasions.length, updated };
  } catch (err) {
    console.warn('⚠️ Occasion Cloudinary image sync skipped:', err.message);
    return { checked: 0, updated: 0, error: err.message };
  }
};

module.exports = {
  OCCASION_CLOUDINARY_IMAGES,
  getDefaultOccasionCloudinaryImage,
  syncOccasionCloudinaryImagesInDb,
};
