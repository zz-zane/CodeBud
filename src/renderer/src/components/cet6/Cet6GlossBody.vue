<script setup lang="ts">
/**
 * 生词释义正文：意思 / 翻译 / 搭配 / 句子结构 / 例句 / 相似单词。列表展开、翻卡背面、搜索结果三处共用。
 * centered（闪卡背面）：意思与搭配居中，默认插槽（原句、出处）接在其后，例句 / 相似单词在居中的同宽栏里左对齐。
 */
import type { Cet6Gloss } from '../../../../shared/cet6-vocab'
import { CET6 } from '../../lib/copy'

defineProps<{ gloss: Cet6Gloss; centered?: boolean }>()
</script>

<template>
  <div class="cg" :class="{ centered }">
    <p v-if="gloss.meaning" class="cg-meaning">{{ gloss.meaning }}</p>
    <p v-if="gloss.translation" class="cg-meaning">{{ gloss.translation }}</p>
    <p v-if="gloss.collocations.length" class="pg-meta" lang="en">{{ gloss.collocations.join(' / ') }}</p>
    <ul v-if="gloss.structure.length" class="pg-meta cg-list">
      <li v-for="(line, i) in gloss.structure" :key="i">{{ line }}</li>
    </ul>
    <slot />
    <section v-if="gloss.examples.length" class="cg-sec">
      <h3 class="cg-h">{{ CET6.VOCAB_EXAMPLES }}</h3>
      <ol class="cg-list">
        <li v-for="(ex, i) in gloss.examples" :key="i">
          <span class="cg-en" lang="en">{{ ex.en }}</span>
          <span v-if="ex.zh" class="cg-zh">{{ ex.zh }}</span>
        </li>
      </ol>
    </section>
    <section v-if="gloss.similar.length" class="cg-sec">
      <h3 class="cg-h">{{ CET6.VOCAB_SIMILAR }}</h3>
      <ul class="cg-list cg-similar">
        <li v-for="(s, i) in gloss.similar" :key="i"><span class="cg-word" lang="en">{{ s.word }}</span><span v-if="s.zh" class="cg-zh">{{ s.zh }}</span></li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.cg { display: flex; flex-direction: column; gap: 4px; text-align: left; }
.cg-meaning { margin: 0; font-size: var(--mi-fs-body); line-height: 1.6; text-wrap: pretty; }
.cg.centered { align-items: center; gap: 8px; text-align: center; }
.cg.centered .cg-meaning { font-size: var(--mi-fs-read); font-weight: 500; }
.cg.centered .cg-sec { align-self: stretch; padding-top: var(--mi-sp-3); border-top: 1px dashed var(--mi-border); text-align: left; }
.cg.centered .cg-sec + .cg-sec { padding-top: 0; border-top: 0; }
.cg.centered > .cg-list { align-self: stretch; text-align: left; }
.cg-sec { margin-top: var(--mi-sp-2); }
.cg-h { margin: 0 0 2px; font-size: var(--mi-fs-caption); font-weight: 500; color: var(--mi-text-3); }
.cg-list { display: flex; flex-direction: column; gap: 6px; margin: 0; padding-left: var(--mi-sp-4); }
.cg-list li { display: flex; flex-direction: column; gap: 1px; }
.cg-en { font-family: var(--mi-font-serif); font-size: var(--mi-fs-label); line-height: 1.6; text-wrap: pretty; overflow-wrap: anywhere; }
.cg-zh { color: var(--mi-text-2); font-size: var(--mi-fs-caption); line-height: 1.6; text-wrap: pretty; }
.cg-similar li { flex-direction: row; flex-wrap: wrap; align-items: baseline; gap: var(--mi-sp-2); }
.cg-word { font-family: var(--mi-font-serif); font-weight: 500; }
</style>
