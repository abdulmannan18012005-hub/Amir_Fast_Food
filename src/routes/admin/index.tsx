import { createFileRoute } from '@tanstack/react-router';
import { KitchenKDSRoute } from './kitchen';

export const Route = createFileRoute('/admin/')({
  component: KitchenKDSRoute,
  head: () => ({
    meta: [{ title: 'Admin Dashboard - Amir Fast Food' }, { name: 'robots', content: 'noindex' }],
    links: [{ rel: 'manifest', href: '/admin.webmanifest' }],
  }),
});
