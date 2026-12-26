import { readdirSync, openSync, closeSync, fstatSync, readSync, constants } from 'node:fs'
import { resolve, join } from 'node:path'
import { idSchema } from '../src/schema.ts'
import { ExecutorFailure } from '../src/executor.ts'
/** 技能目录由服务端管理员配置。只读取直接目录下的普通 .md 文件；不解释命令，不扩展权限。 */
export function listLocalSkills(env = process.env): string[] {
  if (!env.AI_SKILLS_DIR) return []
  try {
    return readdirSync(resolve(env.AI_SKILLS_DIR), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name.slice(0, -3))
      .filter((id) => idSchema.safeParse(id).success)
      .sort()
      .slice(0, 100)
  } catch {
    return []
  }
}
export function loadLocalSkill(name: string): string {
  if (!idSchema.safeParse(name).success || !listLocalSkills().includes(name))
    throw new ExecutorFailure('本地技能未登记：' + name, { code: 'input_error' })
  let fd: number | undefined
  try {
    fd = openSync(
      join(resolve(process.env.AI_SKILLS_DIR!), name + '.md'),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    )
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > 16384) throw Error('技能超过限制')
    const bytes = Buffer.alloc(16385)
    const count = readSync(fd, bytes, 0, bytes.length, 0)
    if (count > 16384) throw Error('技能超过限制')
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, count))
  } catch {
    throw new ExecutorFailure('本地技能读取失败：' + name, { code: 'input_error' })
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
