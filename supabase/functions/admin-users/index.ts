import { requireAdmin } from '../_shared/requireAdmin.ts';
import {
  createAdminUsersHandler,
  type AdminUsersRepository,
} from '../_shared/adminUsers.ts';
import type { SupabaseUser } from '../../../src/types.ts';

const userFields =
  'id,firebase_uid,full_name,email,mobile,avatar_url,day_streak,books_read,events_count,chant_count,bookmarks,created_at,updated_at';
const configuredOrigins = Deno.env.get('ADMIN_USERS_ALLOWED_ORIGINS') ?? '';
const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  ...configuredOrigins.split(',').map(origin => origin.trim()).filter(Boolean),
];

const handler = createAdminUsersHandler({
  allowedOrigins,
  async authorize(request, write): Promise<AdminUsersRepository> {
    const { db } = await requireAdmin(request, write);
    const users = () => db.from('users');

    return {
      async list() {
        return await users().select(userFields).order('created_at', { ascending: false }) as {
          data: SupabaseUser[] | null;
          error: { code?: string } | null;
        };
      },
      async listRecipients() {
        return await users().select('id,full_name,email,avatar_url,mobile').order('full_name') as {
          data: Array<Pick<SupabaseUser, 'id' | 'full_name' | 'email' | 'avatar_url' | 'mobile'>> | null;
          error: { code?: string } | null;
        };
      },
      async update(id, values) {
        return await users().update({ ...values, updated_at: new Date().toISOString() })
          .eq('id', id).select(userFields).maybeSingle() as {
            data: SupabaseUser | null;
            error: { code?: string } | null;
          };
      },
      async delete(ids) {
        return await users().delete().in('id', ids).select('id') as {
          data: Array<{ id: string }> | null;
          error: { code?: string } | null;
        };
      },
    };
  },
});

Deno.serve(handler);
