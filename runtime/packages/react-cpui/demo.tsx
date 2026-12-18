import { useState } from 'react'
import {
  Badge, Button, Card, Checkbox, Column, Progress, RadioGroup, Row, Segmented,
  Separator, Slider, Switch, Tabs, Text, TextInput,
} from './components.tsx'

type Plan = {
  name: string
  sessions: number
  minutes: number
  breaks: boolean
  short: number
  long: number
  every: number
  afterLast: boolean
}
type Update = (changes: Partial<Plan>) => void
const defaults: Plan = {
  name: 'Deep work', sessions: 4, minutes: 25,
  breaks: true, short: 5, long: 15, every: 4, afterLast: false,
}
const colors = { ink: '#183F39', muted: '#58716B', line: '#D7E3DD',
  focus: '#90D9B4', short: '#FFCC80', long: '#C4B7FF' }
const sections = ['Sessions', 'Breaks'] as const
const lengths = [20, 25, 45, 60].map(value => ({ label: value + ' min', value }))
const intervals = [2, 3, 4].map(value => ({ label: value + ' sessions', value }))
const label = { fontSize: 14, weight: 600, color: colors.ink }
const note = { fontSize: 13, color: colors.muted }
const panel = { height: 422, padding: 20, background: '#FFFFFF', radius: 16,
  borderColor: colors.line, borderWidth: 1 }

function Sessions({ plan, update }: { plan: Plan; update: Update }) {
  return (
    <Column width="fill" gap={19}>
      <Column width="fill" gap={7}>
        <Text {...label}>Preset name</Text>
        <TextInput width="fill" ariaLabel="Preset name" placeholder="Name this plan" maxLength={22}
          clearable value={plan.name} onChange={name => update({ name })} />
      </Column>
      <Column width="fill" gap={7}>
        <Text {...label}>Focus length</Text>
        <Segmented<number> width="fill" options={lengths} value={plan.minutes} onChange={minutes => update({ minutes })} />
      </Column>
      <Separator />
      <Row width="fill" align="center" justify="between">
        <Column gap={4}>
          <Text {...label}>Sessions</Text>
          <Text {...note}>Choose between 1 and 8.</Text>
        </Column>
        <Row align="center" gap={6}>
          <Button variant="outline" width={34} ariaLabel="Fewer sessions" disabled={plan.sessions <= 1}
            onClick={() => update({ sessions: plan.sessions - 1 })}>-</Button>
          <Text width={31} textAlign="center" fontSize={18} weight={700} color={colors.ink}>{plan.sessions}</Text>
          <Button variant="outline" width={34} ariaLabel="More sessions" disabled={plan.sessions >= 8}
            onClick={() => update({ sessions: plan.sessions + 1 })}>+</Button>
        </Row>
      </Row>
      <Separator />
      <Column gap={6}>
        <Switch value={plan.breaks} onChange={breaks => update({ breaks })}>Include breaks</Switch>
        <Text {...note}>Adjust rest times in the Breaks tab.</Text>
      </Column>
    </Column>
  )
}

function Breaks({ plan, update }: { plan: Plan; update: Update }) {
  return (
    <Column width="fill" gap={16}>
      <Switch value={plan.breaks} onChange={breaks => update({ breaks })}>Include breaks</Switch>
      <Separator />
      {(['short', 'long'] as const).map(kind => {
        const title = kind === 'short' ? 'Short break' : 'Long break'
        return (
          <Column key={kind} width="fill" gap={6}>
            <Row width="fill" align="center" justify="between">
              <Text {...label}>{title}</Text>
              <Text {...label}>{plan[kind]} min</Text>
            </Row>
            <Slider ariaLabel={title} width="fill" disabled={!plan.breaks}
              min={kind === 'short' ? 1 : 10} max={kind === 'short' ? 10 : 30}
              step={1} value={plan[kind]} onChange={value => update({ [kind]: value })} />
          </Column>
        )
      })}
      <Column gap={8}>
        <Text {...label}>Take a long break every</Text>
        <RadioGroup<number> options={intervals} horizontal disabled={!plan.breaks}
          value={plan.every} onChange={every => update({ every })} />
      </Column>
      <Checkbox disabled={!plan.breaks} value={plan.afterLast}
        onChange={afterLast => update({ afterLast })}>Include a break after the last session</Checkbox>
    </Column>
  )
}

function duration(total: number) {
  const hours = Math.floor(total / 60)
  return hours ? hours + 'h ' + total % 60 + 'm' : total + 'm'
}

function Preview({ plan }: { plan: Plan }) {
  type Phase = 'focus' | 'short' | 'long'
  const sequence: Phase[] = []
  const totals = { focus: 0, short: 0, long: 0 }
  const minutes = { focus: plan.minutes, short: plan.short, long: plan.long }
  for (let i = 1; i <= plan.sessions; i++) {
    sequence.push('focus')
    if (plan.breaks && (i < plan.sessions || plan.afterLast)) {
      sequence.push(i % plan.every === 0 ? 'long' : 'short')
    }
  }
  for (const phase of sequence) totals[phase] += minutes[phase]
  const total = totals.focus + totals.short + totals.long
  const share = totals.focus / total
  const labels = { focus: 'Focus time', short: 'Short breaks', long: 'Long breaks' }
  // Reserve two pixels per bar so a one-minute break stays visible.
  const span = 224 - sequence.length * 2 - (sequence.length - 1) * 2
  return (
    <Card {...panel} width={300} padding={16} gap={17}>
      <Column width="fill" padding={17} gap={8} radius={12} background="#134B41">
        <Row width="fill" align="center" justify="between">
          <Text fontSize={12} weight={700} color="#AAF1D0">LIVE PREVIEW</Text>
          <Text fontSize={13} color="#E2F3EB">{plan.sessions === 1 ? '1 session' : plan.sessions + ' sessions'}</Text>
        </Row>
        <Text width="fill" maxLines={1} fontSize={17} weight={600} color="#FFFFFF">{plan.name.trim() || 'Untitled plan'}</Text>
        <Text fontSize={36} weight={700} color="#FFFFFF">{duration(total)}</Text>
        <Row gap={2} height={14}>
          {sequence.map((phase, index) =>
            <Column key={index} width={2 + span * minutes[phase] / total} height={14} radius={3}
              background={colors[phase]} />)}
        </Row>
      </Column>
      <Column width="fill" paddingX={5} gap={14}>
        {(['focus', 'short', 'long'] as const).map(kind =>
          <Row key={kind} width="fill" align="center" justify="between">
            <Row gap={9} align="center">
              <Column width={11} height={11} radius={3} background={colors[kind]} />
              <Text fontSize={14} color={colors.ink}>{labels[kind]}</Text>
            </Row>
            <Text {...label}>{totals[kind]} min</Text>
          </Row>)}
        <Separator />
        <Row width="fill" align="center" justify="between">
          <Text {...label}>Focus share</Text>
          <Text {...label}>{Math.round(share * 100)}%</Text>
        </Row>
        <Progress width="fill" value={share} />
      </Column>
    </Card>
  )
}

export default function Demo() {
  const [plan, setPlan] = useState<Plan>(defaults)
  const [saved, setSaved] = useState<Plan | null>(null)
  const [section, setSection] = useState<(typeof sections)[number]>('Sessions')
  const update: Update = changes => setPlan(previous => ({ ...previous, ...changes }))
  const current = saved !== null && (Object.keys(saved) as (keyof Plan)[]).every(k => plan[k] === saved[k])
  const valid = plan.name.trim().length > 0
  const reset = () => { setPlan(defaults); setSection('Sessions') }
  return (
    <Column width="fill" height="fill" padding={22} gap={16} justify="center" background="#F3F7F4">
      <Row width="fill" height={50} align="center" justify="between">
        <Row align="center" gap={13}>
          <Column width={44} height={44} radius={13} align="center" justify="center" background="#145C50">
            <Text color="#FFFFFF" fontSize={24} weight={700}>N</Text>
          </Column>
          <Column gap={2}>
            <Text fontSize={23} weight={700} color={colors.ink}>Focus planner</Text>
            <Text {...note}>Plan a block of work and see how your time adds up.</Text>
          </Column>
        </Row>
        <Badge tone={current ? 'success' : 'accent'}>{current ? 'Saved' : saved ? 'Unsaved changes' : 'Draft'}</Badge>
      </Row>
      <Row width="fill" gap={16}>
        <Card {...panel} width="fill" gap={19}>
          <Tabs options={sections} value={section} onChange={setSection} line />
          {section === 'Sessions' ? <Sessions plan={plan} update={update} /> : <Breaks plan={plan} update={update} />}
        </Card>
        <Preview plan={plan} />
      </Row>
      <Row width="fill" height={48} justify="between" align="center">
        <Text {...note}>{!valid ? 'Enter a preset name to save.' : current ? 'Saved until you leave the planner.' :
          saved ? 'Restore your preset before leaving the planner.' : 'Presets are cleared when you leave the planner.'}</Text>
        <Row gap={9} align="center">
          <Button variant="ghost" onClick={reset}>Reset</Button>
          <Button variant="outline" disabled={!saved || current}
            onClick={() => { if (saved) setPlan(saved) }}>Restore</Button>
          <Button width={116} variant="primary" disabled={!valid || current}
            onClick={() => setSaved(plan)}>Save preset</Button>
        </Row>
      </Row>
    </Column>
  )
}
