import { Box, NoSelect, ScrollBox, Text } from '@hermes/ink'
import { useStore } from '@nanostores/react'
import { memo, useState } from 'react'

import { $uiState } from '../app/uiStore.js'
import { useTurnSelector } from '../app/turnStore.js'
import {
  boundedLiveRenderText,
  compactPreview,
  formatToolCall
} from '../lib/text.js'
import type { Theme } from '../theme.js'
import type { ActiveTool, TodoItem } from '../types.js'

import { Spinner } from './thinking.js'

// ── Progress Tracker (from todos) ──────────────────────────────────

function ProgressTracker({ todos, t }: { todos: TodoItem[]; t: Theme }) {
  const done = todos.filter(td => td.status === 'completed').length
  const total = todos.length
  const pct = total > 0 ? Math.round((done / total) * 100) : 0

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold color={t.color.accent}>
        Progress {total > 0 ? `${done}/${total} (${pct}%)` : ''}
      </Text>
      {total > 0 && (
        <Box flexDirection="column">
          <Box>
            <Text color={t.color.border}>
              {'█'.repeat(Math.round(pct / 10))}
              {'░'.repeat(10 - Math.round(pct / 10))}
            </Text>
          </Box>
          {todos.map(td => {
            const icon =
              td.status === 'completed' ? '✓' :
              td.status === 'in_progress' ? '◉' :
              td.status === 'cancelled' ? '✗' : '○'
            const color =
              td.status === 'completed' ? t.color.statusGood :
              td.status === 'in_progress' ? t.color.accent :
              td.status === 'cancelled' ? t.color.error : t.color.muted
            return (
              <Text color={color} key={td.id} wrap="truncate-end">
                {`  ${icon} ${td.content}`}
              </Text>
            )
          })}
        </Box>
      )}
    </Box>
  )
}

// ── Active Tools ───────────────────────────────────────────────────

function ActiveTools({ tools, cols, t }: { tools: ActiveTool[]; cols: number; t: Theme }) {
  if (!tools.length) return null

  const w = Math.max(20, cols - 4)

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold color={t.color.accent}>Running</Text>
      {tools.map(tool => {
        const label = formatToolCall(tool.name, tool.context)
        return (
          <Box key={tool.id}>
            <Spinner color={t.color.accent} variant="tool" />
            <Text color={t.color.muted}> </Text>
            <Text color={t.color.text} wrap="truncate-end">
              {compactPreview(label, w - 4)}
            </Text>
          </Box>
        )
      })}
    </Box>
  )
}

// ── Tool Trail ─────────────────────────────────────────────────────

function ToolTrail({ trail, cols, t }: { trail: string[]; cols: number; t: Theme }) {
  const [open, setOpen] = useState(true)
  const w = Math.max(20, cols - 4)

  if (!trail.length) return null

  const display = open ? trail.slice(-30) : trail.slice(-4)

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box onClick={() => setOpen(o => !o)}>
        <Text color={t.color.accent}>{open ? '▾ ' : '▸ '}</Text>
        <Text bold color={t.color.accent}>Tool History</Text>
        <Text color={t.color.muted}> ({trail.length})</Text>
      </Box>
      {display.map((line, i) => (
        <Text color={t.color.muted} key={i} wrap="truncate-end">
          {`  ${compactPreview(line, w - 2)}`}
        </Text>
      ))}
      {open && trail.length > 30 && (
        <Text color={t.color.muted}>  …and {trail.length - 30} more</Text>
      )}
    </Box>
  )
}

// ── Reasoning ──────────────────────────────────────────────────────

function ReasoningPane({ cols, reasoning, streaming, t }: {
  cols: number
  reasoning: string
  streaming: boolean
  t: Theme
}) {
  const [open, setOpen] = useState(true)
  const w = Math.max(20, cols - 4)

  if (!reasoning.trim()) return null

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box onClick={() => setOpen(o => !o)}>
        <Text color={t.color.accent}>{open ? '▾ ' : '▸ '}</Text>
        <Text bold color={t.color.accent}>Thinking</Text>
        {streaming && (
          <Text color={t.color.accent}>
            {' '}<Spinner color={t.color.accent} variant="think" />
          </Text>
        )}
      </Box>
      {open && (
        <Text color={t.color.muted} wrap="wrap-trim">
          {boundedLiveRenderText(reasoning, { maxChars: (w - 2) * 4 })}
        </Text>
      )}
    </Box>
  )
}

// ── Activity ───────────────────────────────────────────────────────

function ActivityFeed({ activity, cols, t }: {
  activity: { id: number; text: string; tone: 'error' | 'info' | 'warn' }[]
  cols: number
  t: Theme
}) {
  const w = Math.max(20, cols - 4)

  if (!activity.length) return null

  const toneColor = (tone: string) =>
    tone === 'error' ? t.color.error : tone === 'warn' ? t.color.warn : t.color.muted

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold color={t.color.accent}>Activity</Text>
      {activity.slice(-10).map(item => (
        <Text color={toneColor(item.tone)} key={item.id} wrap="truncate-end">
          {compactPreview(item.text, w)}
        </Text>
      ))}
    </Box>
  )
}

// ── Main Sidebar ───────────────────────────────────────────────────

export const ActivitySidebar = memo(function ActivitySidebar({ cols }: { cols: number }) {
  const ui = useStore($uiState)
  const t = ui.theme

  const tools = useTurnSelector(state => state.tools)
  const trail = useTurnSelector(state => state.turnTrail)
  const reasoning = useTurnSelector(state => state.reasoning)
  const reasoningStreaming = useTurnSelector(state => state.reasoningStreaming)
  const activity = useTurnSelector(state => state.activity)
  const todos = useTurnSelector(state => state.todos)
  const outcome = useTurnSelector(state => state.outcome)
  const streaming = useTurnSelector(state => state.streaming)

  const sidebarW = Math.max(28, Math.min(50, Math.floor(cols * 0.32)))

  const hasContent = tools.length > 0 || trail.length > 0 || reasoning.trim() ||
    activity.length > 0 || todos.length > 0 || !!streaming || !!outcome

  if (!hasContent) {
    return (
      <Box flexDirection="column" paddingX={1} width={sidebarW}>
        <Box borderColor={t.color.border} borderStyle="round" flexDirection="column" paddingX={1} paddingY={1}>
          <Text color={t.color.muted}>⌁ idle</Text>
        </Box>
      </Box>
    )
  }

  return (
    <NoSelect flexShrink={0} paddingLeft={1} width={sidebarW}>
      <ScrollBox flexDirection="column" flexGrow={1} stickyScroll>
        <Box
          borderColor={t.color.border}
          borderStyle="round"
          flexDirection="column"
          paddingX={1}
          paddingY={1}
        >
          {outcome && (
            <Box marginBottom={1}>
              <Text bold color={outcome.startsWith('error') ? t.color.error : t.color.statusGood}>
                {outcome}
              </Text>
            </Box>
          )}

          {todos.length > 0 && (
            <ProgressTracker t={t} todos={todos} />
          )}

          <ActiveTools cols={sidebarW} t={t} tools={tools} />

          <ReasoningPane
            cols={sidebarW}
            reasoning={reasoning}
            streaming={reasoningStreaming}
            t={t}
          />

          <ToolTrail cols={sidebarW} t={t} trail={trail} />

          <ActivityFeed activity={activity} cols={sidebarW} t={t} />

          {streaming && !tools.length && !reasoning.trim() && (
            <Box>
              <Spinner color={t.color.accent} variant="think" />
              <Text color={t.color.muted}> streaming…</Text>
            </Box>
          )}
        </Box>
      </ScrollBox>
    </NoSelect>
  )
})
