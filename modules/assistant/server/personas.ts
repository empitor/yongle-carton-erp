// 小甬和小勒在服务端用的：系统提示词里的合称、默认谁出面、模型没说清时按工具判断归谁。
// 两端都用的代号、名字和认代号（readSpeaker）在 shared/assistant-personas.ts。
import { speakerNames, type AssistantSpeaker } from '../shared/index.js';

export const speakerPairName = speakerNames.yong + '和' + speakerNames.le;
export const DEFAULT_SPEAKER: AssistantSpeaker = 'yong';

/** 模型没说清谁在说话时，按最后用到的业务工具判断归谁。通用工具不算数。 */
const toolOwners: Record<string, AssistantSpeaker> = {
  order_import: 'yong',
  inbox: 'yong',
  marks: 'yong',
  overview: 'yong',
  prompts: 'yong',
  arrival: 'le',
  purchase: 'le',
  flow: 'le',
  inventory: 'le',
  finance: 'le',
};
export function speakerForTools(names: readonly string[]): AssistantSpeaker | undefined {
  for (let i = names.length - 1; i >= 0; i--) {
    const owner = toolOwners[names[i].split('.')[0]];
    if (owner) return owner;
  }
  return undefined;
}
