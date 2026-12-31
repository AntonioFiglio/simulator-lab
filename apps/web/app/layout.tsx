import "./globals.css";
import App from "@/components/App";
export const metadata = {
  title: "Simula — Consumer Simulation Lab",
  description:
    "Compare produtos, serviços e projetos por perfil sintético e valide hipóteses com pessoas.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <App />
        {children}
      </body>
    </html>
  );
}
