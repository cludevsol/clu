import "./globals.css";

export const metadata = {
  title: "AI Token Operator",
  description: "Autonomous token agent dashboard"
};

export default function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[color:var(--bg)] text-[color:var(--text)]">
        <div className="relative min-h-screen">
          {children}
        </div>
      </body>
    </html>
  );
}
