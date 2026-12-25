import { Router } from 'express';
import { query } from '../db.js';
import { authenticate, requireRole } from '../middleware/auth.js';

export const adminRouter = Router();

adminRouter.use(authenticate, requireRole('admin'));

adminRouter.get('/users', async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.email, u.full_name, u.role, u.org_name, u.is_active,
            u.last_login_at, u.created_at, w.balance_paise
       FROM users u
       LEFT JOIN wallets w ON w.owner_id = u.id
      ORDER BY u.created_at`,
  );
  res.json({
    users: rows.map((row) => ({
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      orgName: row.org_name,
      isActive: row.is_active,
      lastLoginAt: row.last_login_at,
      createdAt: row.created_at,
      balancePaise: row.balance_paise,
    })),
  });
});
