import { LoginForm } from "./form";
export default function LoginPage() {
  return (
    <main className="min-h-screen grid place-items-center p-4">
      <div className="w-full max-w-sm space-y-4">
        <div className="text-center">
          <h1 className="text-3xl font-bold text-gold tracking-wide">WEALTH AI</h1>
          <p className="text-slate-400 text-sm mt-1">วางแผนการลงทุนหุ้นสหรัฐแบบ DCA</p>
        </div>
        <LoginForm />
      </div>
    </main>
  );
}
