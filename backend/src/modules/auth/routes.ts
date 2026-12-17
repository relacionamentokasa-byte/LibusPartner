import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { authMiddleware, getJwtSecret, jwtOptions } from '../../middlewares/auth.js';
import { sendResetPasswordEmail } from '../../lib/email.js';
import { createAuditLog } from '../../lib/audit.js';

export const authRouter = Router();

const passwordSchema = z.string()
  .min(8, 'A senha deve ter pelo menos 8 caracteres')
  .regex(/[A-Za-z]/, 'A senha deve conter pelo menos uma letra')
  .regex(/[0-9]/, 'A senha deve conter pelo menos um número');

const hashResetToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

const loginSchema = z.object({
  email: z.string().email('E-mail inválido'),
  password: z.string().min(1, 'Senha é obrigatória')
});

authRouter.post('/login', async (req: Request, res: Response) => {
  try {
    const { email, password } = loginSchema.parse(req.body);

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: { workspace: true }
    });

    if (!user || !user.active || !user.workspace.active || (user.workspace.expiresAt && user.workspace.expiresAt <= new Date())) {
      return res.status(401).json({ error: 'Credenciais inválidas ou usuário inativo' });
    }

    const passwordMatch = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatch) {
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }

    const payload = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      workspaceId: user.workspaceId,
      workspaceKey: user.workspace.key,
      workspaceName: user.workspace.name,
      mustChangePassword: user.workspace.key === 'LATAM_DEMO' ? false : user.mustChangePassword
    };

    const token = jwt.sign(payload, getJwtSecret(), {
      ...jwtOptions,
      expiresIn: '2h'
    });

    return res.json({
      token,
      user: payload
    });
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.errors[0].message });
    }
    console.error('Erro detalhado no login:', err);
    return res.status(500).json({ error: 'Erro interno ao autenticar' });
  }
});

authRouter.get('/me', authMiddleware, async (req: Request, res: Response) => {
  const user = await prisma.user.findFirst({
    where: { id: req.user!.id, workspaceId: req.user!.workspaceId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      mustChangePassword: true,
      signatureImage: true,
      workspaceId: true,
      workspace: { select: { key: true, name: true } }
    }
  });
  return res.json({
    user: user && {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      mustChangePassword: user.workspace.key === 'LATAM_DEMO' ? false : user.mustChangePassword,
      signatureImage: user.signatureImage,
      workspaceId: user.workspaceId,
      workspaceKey: user.workspace.key,
      workspaceName: user.workspace.name
    }
  });
});

const signatureSchema = z.object({
  signatureImage: z.string().startsWith('data:image/', 'Envie uma imagem de assinatura válida').max(2_000_000, 'A assinatura deve ter no máximo 2 MB')
});

authRouter.patch('/signature', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { signatureImage } = signatureSchema.parse(req.body);
    const existing = await prisma.user.findFirst({
      where: { id: req.user!.id, workspaceId: req.user!.workspaceId },
      select: { id: true }
    });
    if (!existing) return res.status(404).json({ error: 'Usuário não encontrado' });
    const user = await prisma.user.update({
      where: { id: existing.id },
      data: { signatureImage },
      select: { id: true, name: true, email: true, role: true, mustChangePassword: true, signatureImage: true }
    });
    return res.json({ success: true, user });
  } catch (err: any) {
    if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors[0].message });
    return res.status(500).json({ error: 'Erro ao salvar assinatura padrão' });
  }
});

authRouter.delete('/signature', authMiddleware, async (req: Request, res: Response) => {
  const existing = await prisma.user.findFirst({
    where: { id: req.user!.id, workspaceId: req.user!.workspaceId },
    select: { id: true }
  });
  if (!existing) return res.status(404).json({ error: 'Usuário não encontrado' });

  const user = await prisma.user.update({
    where: { id: existing.id },
    data: { signatureImage: null },
    select: { id: true, name: true, email: true, role: true, mustChangePassword: true, signatureImage: true }
  });
  return res.json({ success: true, user });
});

// Solicitação de Recuperação de Senha (Esqueceu a senha)
const forgotPasswordSchema = z.object({
  email: z.string().email('Informe um e-mail válido')
});

authRouter.post('/forgot-password', async (req: Request, res: Response) => {
  try {
    const { email } = forgotPasswordSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase().trim();

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { workspace: true }
    });

    // A conta compartilhada LATAM não permite recuperação de senha individual.
    if (user?.workspace?.key === 'LATAM_DEMO') {
      return res.json({
        success: true,
        message: 'Se o e-mail estiver cadastrado em nossa base, as instruções de recuperação foram enviadas.'
      });
    }

    // Por boas práticas de segurança, retornamos mensagem genérica caso o e-mail não exista
    if (!user || !user.active) {
      return res.json({
        success: true,
        message: 'Se o e-mail estiver cadastrado em nossa base, as instruções de recuperação foram enviadas.'
      });
    }

    // Gerar token criptografado único com expiração de 1 hora
    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetPasswordExpires = new Date(Date.now() + 3600000); // 1 hora a partir de agora

    await prisma.user.update({
      where: { id: user.id },
      data: {
        resetPasswordToken: hashResetToken(resetToken),
        resetPasswordExpires
      }
    });

    const clientUrl = process.env.FRONTEND_URL || 'http://localhost:5180';
    const resetLink = `${clientUrl}/reset-password?token=${resetToken}`;

    await sendResetPasswordEmail({
      toEmail: user.email,
      userName: user.name,
      resetLink
    });

    await createAuditLog({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role as any,
        workspaceId: user.workspaceId
      },
      action: 'UPDATE',
      entity: 'USER',
      entityId: user.id,
      details: { action: 'SOLICITACAO_RESET_SENHA', ip: req.ip },
      ipAddress: req.ip
    });

    return res.json({
      success: true,
      message: 'Se o e-mail estiver cadastrado em nossa base, as instruções de recuperação foram enviadas.'
    });
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.errors[0].message });
    }
    console.error('Erro no forgot-password:', err);
    return res.status(500).json({ error: 'Erro ao processar solicitação de recuperação de senha' });
  }
});

// Validação e Definição da Nova Senha via Token
const resetPasswordWithTokenSchema = z.object({
  token: z.string().min(1, 'Token de recuperação é obrigatório'),
  newPassword: passwordSchema
});

authRouter.post('/reset-password-with-token', async (req: Request, res: Response) => {
  try {
    const { token, newPassword } = resetPasswordWithTokenSchema.parse(req.body);

    const user = await prisma.user.findFirst({
      where: {
        resetPasswordToken: hashResetToken(token),
        resetPasswordExpires: {
          gt: new Date()
        }
      },
      include: { workspace: true }
    });

    if (!user || !user.active) {
      return res.status(400).json({
        error: 'O link de recuperação é inválido ou expirou. Por favor, solicite uma nova redefinição.'
      });
    }
    if (user.workspace?.key === 'LATAM_DEMO') {
      return res.status(403).json({ error: 'A senha da conta compartilhada LATAM é gerenciada pelo administrador do ambiente.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        resetPasswordToken: null,
        resetPasswordExpires: null
      }
    });

    await createAuditLog({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role as any,
        workspaceId: user.workspaceId
      },
      action: 'UPDATE',
      entity: 'USER',
      entityId: user.id,
      details: { action: 'SENHA_REDEFINIDA_COM_SUCESSO_VIA_TOKEN' },
      ipAddress: req.ip
    });

    return res.json({
      success: true,
      message: 'Sua senha foi redefinida com sucesso! Você já pode realizar o login.'
    });
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.errors[0].message });
    }
    console.error('Erro no reset-password-with-token:', err);
    return res.status(500).json({ error: 'Erro ao redefinir senha' });
  }
});

// Alteração de Senha do Próprio Usuário (Logado)
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Senha atual é obrigatória'),
  newPassword: passwordSchema
});

authRouter.post('/change-password', authMiddleware, async (req: Request, res: Response) => {
  try {
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    const userId = req.user!.id;

    const user = await prisma.user.findFirst({
      where: { id: userId, workspaceId: req.user!.workspaceId }
    });

    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }
    if (user.workspaceId === req.user!.workspaceId && req.user!.workspaceKey === 'LATAM_DEMO') {
      return res.status(403).json({ error: 'A senha da conta compartilhada LATAM é gerenciada pelo administrador do ambiente.' });
    }

    const passwordMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!passwordMatch) {
      return res.status(400).json({ error: 'Senha atual incorreta' });
    }

    if (currentPassword === newPassword) {
      return res.status(400).json({ error: 'A nova senha deve ser diferente da senha atual' });
    }

    const newPasswordHash = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: newPasswordHash,
        mustChangePassword: false
      }
    });

    return res.json({
      success: true,
      message: 'Senha alterada com sucesso',
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        mustChangePassword: false
      }
    });
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: err.errors[0].message });
    }
    return res.status(500).json({ error: 'Erro ao alterar senha' });
  }
});

