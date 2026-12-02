import { createFileRoute } from '@tanstack/react-router';
import {
  formatShopHoursRange,
  SHOP_COD_FEE,
  SHOP_COD_THRESHOLD,
  SHOP_DELIVERY_FEE_PER_KM,
  SHOP_DELIVERY_MAX_KM,
  SHOP_DELIVERY_RADIUS_FREE_KM,
  SHOP_PHONE_DISPLAY,
  SHOP_WHATSAPP,
} from '../lib/shop';
import { getConfiguredShopHours } from '../server/shopSettings';

export const Route = createFileRoute('/llms.txt')({
  server: {
    handlers: {
      GET: async () => {
        const hours = await getConfiguredShopHours();
        const range = formatShopHoursRange(hours);
        const body = [
          '# Amir Fast Food',
          '',
          '> Shawarma, smash burgers and combos in Kakazai, Lahore, Pakistan.',
          '',
          '## Pages',
          '',
          '- [Home](https://amir-fast-food.vercel.app/)',
          '- [Menu](https://amir-fast-food.vercel.app/menu)',
          '- [Locations](https://amir-fast-food.vercel.app/locations)',
          '- [Checkout](https://amir-fast-food.vercel.app/checkout)',
          '- [Privacy Policy](https://amir-fast-food.vercel.app/privacy)',
          '- [Terms of Use](https://amir-fast-food.vercel.app/terms)',
          '',
          '## Contact',
          '',
          `- Phone: ${SHOP_PHONE_DISPLAY}`,
          `- WhatsApp: https://wa.me/${SHOP_WHATSAPP}`,
          '- Facebook: https://www.facebook.com/Amirfastfoodofficial/',
          '- Address: Post Office Mansoora, Anwar Market, Peco Road, Kakazai, Lahore, Pakistan',
          '',
          '## Hours',
          '',
          `${range} PKT (daily)`,
          '',
          '## Delivery',
          '',
          `Free delivery within ${SHOP_DELIVERY_RADIUS_FREE_KM} km. PKR ${SHOP_DELIVERY_FEE_PER_KM}/extra km beyond ${SHOP_DELIVERY_RADIUS_FREE_KM} km up to ${SHOP_DELIVERY_MAX_KM} km max. COD fee PKR ${SHOP_COD_FEE} if subtotal < PKR ${SHOP_COD_THRESHOLD}.`,
          '',
        ].join('\n');

        return new Response(body, {
          status: 200,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
          },
        });
      },
    },
  },
});
