const AVATAR_COLORS = ['#7c3aed', '#14b8a6', '#d97706', '#2563eb', '#16a34a', '#db2777', '#0891b2'];

/** A person's letter-avatar color: the same everywhere they show up. */
export function avatarColor(user: { agoraUserId: number }): string {
  return AVATAR_COLORS[Math.abs(user.agoraUserId) % AVATAR_COLORS.length];
}
