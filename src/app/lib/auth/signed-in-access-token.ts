/** The two Supabase Auth reads the check needs: the verified user, and the session taken unverified from cookies. */
export type SignedInAuth = {
    getUser(): Promise<{ data: { user: { id: string } | null } }>;
    getSession(): Promise<{ data: { session: { access_token: string; user: { id: string } } | null } }>;
};

/** The verified user's access token, or null when nobody is signed in or the session belongs to another user. */
export async function signedInAccessToken(auth: SignedInAuth): Promise<string | null> {
    const { data: { user } } = await auth.getUser();
    if (!user) return null;
    const { data: { session } } = await auth.getSession();
    if (!session || session.user.id !== user.id) return null;
    return session.access_token;
}
