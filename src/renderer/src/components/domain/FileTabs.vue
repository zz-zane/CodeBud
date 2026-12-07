<script setup lang="ts">
/**
 * 练习场多文件标签栏（docs/43 §5 J8、docs/45，对齐设计稿 32 / 33）。
 *
 * 纯展示 + 事件组件，不碰 store、不碰 RunnerPanel：
 * - 分页切换（disabled 运行中依然允许切分页看代码）
 * - 新建文件：点「+ 新建文件」在标签栏内联输入名字，不写扩展名就补默认的，Enter 校验创建、Esc / 失焦取消
 * - 重命名：双击标签名原地变成输入框，校验时传 current 允许与自己同名
 * - 删除：点击 × 弹 MiModal 二次确认，点「删除」后才发 remove；只剩一个文件时不显示 ×
 */
import { computed, nextTick, ref, watch } from 'vue'
import { checkFileName, FILE_EXTS, fileNameOf, type FileNameProblem, type ProjectFile } from '../../../../shared/project-files'
import type { LangOfCode } from '../../../../shared/types'
import { FILE_TABS } from '../../lib/copy'
import { tabNavTarget } from '../../lib/tab-nav'
import MiButton from '../base/MiButton.vue'
import MiModal from '../base/MiModal.vue'

type EditMode =
  | { kind: 'create' }
  | { kind: 'rename'; oldName: string }

const props = withDefaults(
  defineProps<{
    lang: LangOfCode
    files: ProjectFile[]
    active: string
    entry: string | null
    errorCounts: Record<string, number>
    disabled?: boolean
  }>(),
  { disabled: false }
)

const emit = defineEmits<{
  select: [name: string]
  create: [name: string]
  rename: [oldName: string, newName: string]
  remove: [name: string]
}>()

const editing = ref<EditMode | null>(null)
const draft = ref('')
const problem = ref<FileNameProblem | null>(null)
const inputEl = ref<HTMLInputElement | null>(null)
const tabBtns = ref<HTMLButtonElement[]>([])
const pendingDelete = ref<string | null>(null)

const existingNames = computed(() => props.files.map((f) => f.name))
const canDelete = computed(() => props.files.length > 1)
/** 输入框后面那截灰字：自己写了扩展名就不再补 */
const draftExt = computed(() => (draft.value.includes('.') ? '' : FILE_EXTS[props.lang][0]))
const errorMessage = computed(() => (problem.value ? FILE_TABS.PROBLEM[problem.value] : ''))
const editHint = computed(() => {
  if (!editing.value) return ''
  return editing.value.kind === 'create'
    ? FILE_TABS.createHint(props.lang, draft.value)
    : FILE_TABS.RENAME_HINT
})

function setTabBtn(el: unknown, index: number): void {
  if (el instanceof HTMLButtonElement) tabBtns.value[index] = el
}

function setInputEl(el: unknown): void {
  inputEl.value = el instanceof HTMLInputElement ? el : null
}

function errorCountOf(name: string): number {
  const n = props.errorCounts[name] ?? 0
  return n > 0 ? n : 0
}

function focusInput(selectAll: boolean): void {
  void nextTick(() => {
    const el = inputEl.value
    if (!el) return
    el.focus()
    if (selectAll) el.select()
  })
}

function cancelEdit(): void {
  editing.value = null
  draft.value = ''
  problem.value = null
}

function startCreate(): void {
  if (props.disabled) return
  editing.value = { kind: 'create' }
  draft.value = ''
  problem.value = null
  focusInput(false)
}

function startRename(name: string): void {
  if (props.disabled) return
  editing.value = { kind: 'rename', oldName: name }
  // 只有一种扩展名的语言不用显示它；C / C++ 留着，.c 和 .h 才分得清
  draft.value = FILE_EXTS[props.lang].length === 1 ? name.slice(0, -FILE_EXTS[props.lang][0].length) : name
  problem.value = null
  focusInput(true)
}

function onInputChange(): void {
  if (problem.value !== null) problem.value = null
}

function submitEdit(): void {
  const mode = editing.value
  if (!mode || props.disabled) {
    cancelEdit()
    return
  }
  const current = mode.kind === 'rename' ? mode.oldName : undefined
  const err = checkFileName(props.lang, draft.value, existingNames.value, current)
  if (err) {
    problem.value = err
    focusInput(false)
    return
  }
  const name = fileNameOf(props.lang, draft.value)
  cancelEdit()
  if (mode.kind === 'create') {
    emit('create', name)
  } else if (name !== mode.oldName) {
    emit('rename', mode.oldName, name)
  }
}

function onEditKeydown(e: KeyboardEvent): void {
  if (e.isComposing) return
  if (e.key === 'Enter') {
    e.preventDefault()
    submitEdit()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    cancelEdit()
  }
}

function onEditBlur(): void {
  if (editing.value !== null) cancelEdit()
}

function onSelect(name: string): void {
  emit('select', name)
}

function onTabKeydown(e: KeyboardEvent, index: number): void {
  const target = tabNavTarget(e.key, index, props.files.length)
  if (target !== null) {
    e.preventDefault()
    emit('select', props.files[target].name)
    tabBtns.value[target]?.focus()
    return
  }
  if (e.key === 'F2' && !props.disabled) {
    e.preventDefault()
    startRename(props.files[index].name)
  }
}

function askDelete(name: string): void {
  if (props.disabled || !canDelete.value) return
  pendingDelete.value = name
}

function cancelDelete(): void {
  pendingDelete.value = null
}

function confirmDelete(): void {
  const target = pendingDelete.value
  pendingDelete.value = null
  if (target && !props.disabled && canDelete.value) {
    emit('remove', target)
  }
}

watch(
  () => props.disabled,
  (locked) => {
    if (locked) {
      cancelEdit()
      pendingDelete.value = null
    }
  }
)
</script>

<template>
  <div class="java-file-tabs" :class="{ 'is-disabled': disabled }">
    <div class="jft-bar" role="tablist" :aria-label="FILE_TABS.TABLIST_LABEL">
      <template v-for="(file, i) in files" :key="file.name">
        <div
          v-if="editing?.kind === 'rename' && editing.oldName === file.name"
          class="jft-item jft-item-editing"
          :class="{ active: file.name === active }"
        >
          <input
            :ref="setInputEl"
            v-model="draft"
            type="text"
            class="jft-input"
            :class="{ 'is-error': problem !== null }"
            :aria-label="FILE_TABS.renameInputAria(file.name)"
            :aria-invalid="problem !== null"
            spellcheck="false"
            autocomplete="off"
            @input="onInputChange"
            @keydown="onEditKeydown"
            @blur="onEditBlur"
          />
          <span class="jft-ext" aria-hidden="true">{{ draftExt }}</span>
        </div>

        <div
          v-else
          class="jft-item"
          :class="{ active: file.name === active }"
        >
          <button
            :ref="(el) => setTabBtn(el, i)"
            type="button"
            role="tab"
            class="jft-tab"
            :aria-selected="file.name === active"
            :title="disabled ? file.name : FILE_TABS.RENAME_HINT_TITLE"
            @click="onSelect(file.name)"
            @dblclick="startRename(file.name)"
            @keydown="onTabKeydown($event, i)"
          >
            <span
              v-if="entry === file.name"
              class="jft-entry"
              :title="FILE_TABS.ENTRY_TITLE"
              aria-hidden="true"
            >▶</span>
            <span class="jft-name">{{ file.name }}</span>
            <span
              v-if="errorCountOf(file.name) > 0"
              class="jft-err-badge"
              :aria-label="FILE_TABS.errorAria(file.name, errorCountOf(file.name))"
            >{{ errorCountOf(file.name) }}</span>
          </button>
          <button
            v-if="canDelete"
            type="button"
            class="jft-close"
            :disabled="disabled"
            :aria-label="FILE_TABS.deleteAria(file.name)"
            :title="FILE_TABS.deleteAria(file.name)"
            @click="askDelete(file.name)"
          >×</button>
        </div>
      </template>

      <div v-if="editing?.kind === 'create'" class="jft-item jft-item-editing">
        <input
          :ref="setInputEl"
          v-model="draft"
          type="text"
          class="jft-input"
          :class="{ 'is-error': problem !== null }"
          :placeholder="FILE_TABS.CREATE_PLACEHOLDER[lang]"
          :aria-label="FILE_TABS.CREATE_INPUT_ARIA"
          :aria-invalid="problem !== null"
          spellcheck="false"
          autocomplete="off"
          @input="onInputChange"
          @keydown="onEditKeydown"
          @blur="onEditBlur"
        />
        <span class="jft-ext" aria-hidden="true">{{ draftExt }}</span>
      </div>

      <button
        v-else
        type="button"
        class="jft-add"
        :disabled="disabled"
        :aria-label="FILE_TABS.NEW_FILE_ARIA"
        @click="startCreate"
      >
        {{ FILE_TABS.NEW_FILE }}
      </button>
    </div>

    <div v-if="editing !== null" class="jft-feedback">
      <div v-if="errorMessage" class="jft-error-banner" role="alert">
        {{ errorMessage }}
      </div>
      <div v-else class="jft-hint-line">
        {{ editHint }}
      </div>
    </div>

    <MiModal
      :visible="pendingDelete !== null"
      :title="pendingDelete ? FILE_TABS.deleteTitle(pendingDelete) : ''"
      :width="400"
      @update:visible="(v) => { if (!v) cancelDelete() }"
    >
      <p class="jft-modal-body">{{ FILE_TABS.DELETE_BODY }}</p>
      <template #footer>
        <MiButton variant="secondary" @click="cancelDelete">
          {{ FILE_TABS.DELETE_CANCEL }}
        </MiButton>
        <MiButton variant="danger" @click="confirmDelete">
          {{ FILE_TABS.DELETE_CONFIRM }}
        </MiButton>
      </template>
    </MiModal>
  </div>
</template>

<style scoped>
.java-file-tabs {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.jft-bar {
  display: flex;
  align-items: stretch;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: thin;
  background: var(--mi-blue-light);
  border-bottom: 1px solid var(--mi-border);
}

.jft-item {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  border-right: 1px solid var(--mi-border);
  background: transparent;
  transition: background-color var(--mi-dur-fast) var(--mi-ease);
}

.jft-item:hover {
  background: color-mix(in srgb, var(--mi-bg) 55%, transparent);
}

.jft-item.active {
  background: var(--mi-bg);
  box-shadow: inset 0 2px 0 0 var(--mi-blue-deep);
}

.jft-tab {
  display: inline-flex;
  align-items: center;
  gap: var(--mi-sp-2);
  height: 34px;
  padding: 0 var(--mi-sp-2) 0 var(--mi-sp-3);
  border: none;
  background: transparent;
  color: var(--mi-text-2);
  font-family: var(--mi-code);
  font-size: var(--mi-fs-caption);
  font-weight: 400;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.jft-item.active .jft-tab {
  color: var(--mi-text);
  font-weight: 500;
}

.jft-item:not(:has(.jft-close)) .jft-tab {
  padding-right: var(--mi-sp-3);
}

.jft-tab:focus-visible {
  outline: 2px solid var(--mi-blue-deep);
  outline-offset: -2px;
}

.jft-entry {
  color: var(--mi-blue-deep);
  font-size: var(--mi-fs-caption);
  line-height: 1;
}

.jft-name {
  white-space: nowrap;
}

.jft-err-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 var(--mi-sp-1);
  border-radius: 999px;
  background: var(--mi-error-deep);
  color: var(--mi-seal-ink);
  font-family: var(--mi-font-family);
  font-size: var(--mi-fs-caption);
  font-weight: 500;
  line-height: 1;
}

.jft-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-right: var(--mi-sp-1);
  padding: 0;
  border: none;
  border-radius: var(--mi-radius-sm);
  background: transparent;
  color: var(--mi-text-2);
  font-size: var(--mi-fs-body);
  font-weight: 400;
  line-height: 1;
  cursor: pointer;
  transition: background-color var(--mi-dur-fast) var(--mi-ease), color var(--mi-dur-fast) var(--mi-ease);
}

.jft-close:hover:not(:disabled) {
  background: var(--mi-blue);
  color: var(--mi-text);
}

.jft-close:focus-visible {
  outline: 2px solid var(--mi-blue-deep);
  outline-offset: 1px;
}

.jft-close:disabled {
  color: color-mix(in srgb, var(--mi-text-3) 45%, transparent);
  cursor: not-allowed;
}

.jft-item-editing {
  gap: 2px;
  padding: 3px var(--mi-sp-2);
  background: var(--mi-bg);
}

.jft-input {
  width: 112px;
  height: 26px;
  padding: 0 var(--mi-sp-2);
  border: 1.5px solid var(--mi-blue-deep);
  border-radius: var(--mi-radius-sm);
  background: var(--mi-bg);
  color: var(--mi-text);
  font-family: var(--mi-code);
  font-size: var(--mi-fs-caption);
  font-weight: 400;
  outline: none;
}

.jft-input.is-error {
  border-color: var(--mi-error-deep);
}

.jft-ext {
  color: var(--mi-text-3);
  font-family: var(--mi-code);
  font-size: var(--mi-fs-caption);
  user-select: none;
}

.jft-add {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  height: 34px;
  padding: 0 var(--mi-sp-3);
  border: none;
  background: transparent;
  color: var(--mi-text-2);
  font-family: var(--mi-font-family);
  font-size: var(--mi-fs-caption);
  font-weight: 400;
  white-space: nowrap;
  cursor: pointer;
  transition: color var(--mi-dur-fast) var(--mi-ease), background-color var(--mi-dur-fast) var(--mi-ease);
}

.jft-add:hover:not(:disabled) {
  color: var(--mi-text);
  background: color-mix(in srgb, var(--mi-bg) 55%, transparent);
}

.jft-add:focus-visible {
  outline: 2px solid var(--mi-blue-deep);
  outline-offset: -2px;
}

.jft-add:disabled {
  color: color-mix(in srgb, var(--mi-text-3) 50%, transparent);
  cursor: not-allowed;
}

.jft-feedback {
  padding: var(--mi-sp-2) var(--mi-sp-3);
  background: var(--mi-card);
  border-bottom: 1px solid var(--mi-border);
}

.jft-hint-line {
  color: var(--mi-text-3);
  font-size: var(--mi-fs-caption);
  line-height: 1.4;
}

.jft-error-banner {
  display: inline-block;
  padding: var(--mi-sp-1) var(--mi-sp-2);
  border-radius: var(--mi-radius-sm);
  background: var(--mi-error-fill);
  color: var(--mi-error-deep);
  font-size: var(--mi-fs-caption);
  line-height: 1.4;
}

.jft-modal-body {
  margin: 0;
  color: var(--mi-text-2);
  font-size: var(--mi-fs-body);
}
</style>
