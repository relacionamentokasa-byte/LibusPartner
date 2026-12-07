import bcrypt from 'bcryptjs';
import { prisma } from './lib/prisma.js';

const LATAM_WORKSPACE_KEY = 'LATAM_DEMO';
const LATAM_WORKSPACE_NAME = 'LATAM Demo';

async function main() {
  const email = process.env.LATAM_MASTER_EMAIL?.trim().toLowerCase();
  const password = process.env.LATAM_MASTER_PASSWORD;
  const name = process.env.LATAM_MASTER_NAME?.trim() || 'Gestor LATAM Demo';
  const expiresAtValue = process.env.LATAM_WORKSPACE_EXPIRES_AT?.trim();
  const expiresAt = expiresAtValue ? new Date(expiresAtValue) : undefined;

  if (!email || !password) {
    throw new Error('Defina LATAM_MASTER_EMAIL e LATAM_MASTER_PASSWORD para criar o usuário master LATAM.');
  }
  if (expiresAtValue && Number.isNaN(expiresAt?.getTime())) {
    throw new Error('LATAM_WORKSPACE_EXPIRES_AT deve ser uma data ISO 8601 válida.');
  }

  const workspace = await prisma.workspace.upsert({
    where: { key: LATAM_WORKSPACE_KEY },
    update: {
      name: LATAM_WORKSPACE_NAME,
      active: true,
      ...(expiresAt ? { expiresAt } : {})
    },
    create: {
      key: LATAM_WORKSPACE_KEY,
      name: LATAM_WORKSPACE_NAME,
      active: true,
      ...(expiresAt ? { expiresAt } : {})
    }
  });

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, workspaceId: true }
  });

  if (existing && existing.workspaceId !== workspace.id) {
    throw new Error('O e-mail informado já pertence a outro workspace; use um e-mail exclusivo para LATAM.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const user = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: {
          name,
          role: 'GESTOR',
          active: true,
          passwordHash,
          mustChangePassword: false,
          workspaceId: workspace.id
        },
        select: { id: true, email: true, role: true, workspaceId: true }
      })
    : await prisma.user.create({
        data: {
          name,
          email,
          passwordHash,
          role: 'GESTOR',
          active: true,
          mustChangePassword: false,
          workspaceId: workspace.id
        },
        select: { id: true, email: true, role: true, workspaceId: true }
      });

  console.log(`Workspace ${workspace.key} pronto. Usuário ${user.email} ${existing ? 'atualizado' : 'criado'} com sucesso.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Falha ao preparar workspace LATAM.');
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
