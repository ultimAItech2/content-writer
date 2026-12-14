import { loginAction } from "./actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  return (
    <form action={loginAction} className="login card stack">
      <h1>Sign in</h1>
      {error && <p className="flash flash-error">Wrong user name or password.</p>}
      <input type="hidden" name="next" value={next ?? "/"} />
      <label>
        User
        <input name="user" autoComplete="username" required autoFocus />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <button type="submit" className="primary">
        Sign in
      </button>
    </form>
  );
}
