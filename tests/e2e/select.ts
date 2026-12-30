import type { Locator } from '@playwright/test'
/** 使用真实 Radix 弹层和选项，保留业务选择值。 */
export async function choose(trigger: Locator, value: string) {
  await trigger.click()
  await trigger
    .page()
    .getByRole('option')
    .and(trigger.page().locator('[data-value=' + JSON.stringify(value) + ']'))
    .click()
}
