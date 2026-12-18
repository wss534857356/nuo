import { useState, type ReactNode } from 'react'
import {
  Alert, Avatar, AvatarGroup, Badge, Button, Card, Checkbox, Collapsible,
  Column, Empty, Flow, Grid, Heading, Kbd, LineBreak, NumberInput, Pagination,
  Progress, RadioGroup, RangeSlider, Row, Scroll, Segmented, Select, Separator,
  Skeleton, Slider, Spacer, Spinner, Stack, Switch, Tabs, Text, Textarea,
  TextInput, Title, Toggle,
} from './components.tsx'

const ink = '#183F39', muted = '#557069', teal = '#145C50', mint = '#E1F2E9'
const pages = ['Controls', 'Inputs', 'Feedback', 'Layout'] as const
const caption = { fontSize: 13, color: muted }
const label = { fontSize: 14, weight: 600, color: ink }

function Panel({ title, children, width = 'fill' }: {
  title: string; children: ReactNode; width?: number | 'fill'
}) {
  return (
    <Card width={width} height={440} padding={20} radius={16} gap={15}
      background="#FFFFFF" borderWidth={1} borderColor="#D7E3DD">
      <Heading color={ink}>{title}</Heading>
      {children}
    </Card>
  )
}

function Item({ name, value }: { name: string; value: string }) {
  return (
    <Row width="fill" align="center" justify="between">
      <Text {...caption}>{name}</Text>
      <Text {...label}>{value}</Text>
    </Row>
  )
}

function Controls() {
  const [stage, setStage] = useState('To do')
  const [priority, setPriority] = useState('Normal')
  const [team, setTeam] = useState('Design')
  const [assigned, assign] = useState(true)
  const [reminder, remind] = useState(false)
  const [starred, star] = useState(false)
  const [tasks, setTasks] = useState<string[]>([])
  const summary = [team, stage, priority, assigned ? 'Me' : 'Unassigned',
    reminder && 'Reminder', starred && 'Starred'].filter(Boolean).join(' / ')
  return (
    <>
      <Panel title="Task settings" width={386}>
        <Column width="fill" gap={7}>
          <Text {...label}>Status</Text>
          <Segmented<string> width="fill" options={['To do', 'In progress', 'Done']}
            ariaLabel="Status" value={stage} onChange={setStage} />
        </Column>
        <Column gap={8}>
          <Text {...label}>Priority</Text>
          <RadioGroup<string> horizontal options={['Normal', 'High', 'Urgent']}
            ariaLabel="Priority" value={priority} onChange={setPriority} />
        </Column>
        <Column width="fill" gap={7}>
          <Text {...label}>Team</Text>
          <Select<string> width="fill" options={['Design', 'Research', 'Engineering']}
            ariaLabel="Team" value={team} onChange={setTeam} />
        </Column>
        <Separator />
        <Row width="fill" align="center" justify="between">
          <Checkbox value={assigned} onChange={assign}>Assign to me</Checkbox>
          <Switch value={reminder} onChange={remind}>Reminder</Switch>
        </Row>
        <Row width="fill" align="center" justify="between">
          <Toggle value={starred} onChange={star} outline>Starred</Toggle>
          <Button variant="primary" onClick={() => setTasks(old => [...old, summary])}>Create task</Button>
        </Row>
      </Panel>
      <Panel title="Live preview">
        <Column width="fill" radius={12} padding={16} gap={12} background={mint}>
          <Row width="fill" align="center" justify="between">
            <Text fontSize={13} weight={700} color={teal}>{team.toUpperCase()}</Text>
            <Badge tone={stage === 'Done' ? 'success' : 'accent'}>{stage}</Badge>
          </Row>
          <Text fontSize={19} weight={700} color={ink}>Review the prototype</Text>
          <Row align="center" gap={9}>
            <Avatar size={28} name={assigned ? 'Alex Lee' : '?'} color="#FFFFFF" background={teal} />
            <Text color={ink}>{assigned ? 'Assigned to me' : 'Unassigned'}</Text>
            {starred && <Badge tone="warning">Starred</Badge>}
          </Row>
        </Column>
        <Item name="Priority" value={priority} />
        <Item name="Reminder" value={reminder ? 'On' : 'Off'} />
        <Separator />
        <Row width="fill" align="center" justify="between">
          <Text {...label}>Created tasks: {tasks.length}</Text>
          <Button size="small" variant="outline" disabled={!tasks.length}
            onClick={() => setTasks(old => old.slice(0, -1))}>Undo</Button>
        </Row>
        <Text {...caption} width="fill" maxLines={2}>{tasks.at(-1) ?? 'Create a task to keep a snapshot of these settings.'}</Text>
      </Panel>
    </>
  )
}

function Inputs() {
  const [name, rename] = useState('Studio review')
  const [brief, edit] = useState('Bring one open question and a sketch.')
  const [people, count] = useState(4)
  const [length, duration] = useState(45)
  const [[start, end], setHours] = useState<[number, number]>([9, 17])
  const [submitted, submit] = useState('')
  return (
    <>
      <Panel title="Meeting draft" width={386}>
        <Text {...label}>Project name</Text>
        <TextInput width="fill" ariaLabel="Project name" placeholder="Name your project"
          maxLength={32} value={name} clearable onChange={rename} onSubmit={submit} />
        <Text {...label}>Notes</Text>
        <Textarea width="fill" height={90} rows={3} maxLength={180}
          ariaLabel="Notes" value={brief} onChange={edit} />
        <Row width="fill" align="center" justify="between">
          <Text {...label}>People</Text>
          <NumberInput width={118} min={1} max={20} step={1} decimals={0}
            ariaLabel="People" value={people} onChange={count} />
        </Row>
        <Separator />
        <Row gap={8} align="center">
          <Kbd>Enter</Kbd>
          <Text {...caption}>{submitted ? 'Submitted name' : 'Submit the project name'}</Text>
        </Row>
        <Text width="fill" maxLines={1} color={teal}>{submitted || 'No name submitted yet.'}</Text>
      </Panel>
      <Panel title="Schedule">
        <Item name="Meeting duration" value={length + ' min'} />
        <Slider width="fill" min={15} max={120} step={15} ariaLabel="Meeting duration" value={length} onChange={duration} />
        <Item name="Available hours" value={start + ':00 - ' + end + ':00'} />
        <RangeSlider width="fill" min={7} max={22} step={1} ariaLabel="Available hours"
          value={[start, end]} onChange={setHours} />
        <Column width="fill" padding={16} gap={10} radius={12} background={mint}>
          <Text {...label} width="fill" maxLines={1}>{name || 'Untitled project'}</Text>
          <Text {...caption} width="fill" maxLines={2}>{brief || 'No meeting notes'}</Text>
          <Text {...label}>{people * length} person-minutes</Text>
        </Column>
        <Text {...caption}>{Math.floor((end - start) * 60 / length)} complete meetings fit in this time window.</Text>
      </Panel>
    </>
  )
}

function Feedback() {
  const [step, advance] = useState(2)
  const [message, setMessage] = useState(true)
  const [added, add] = useState(false)
  return (
    <>
      <Panel title="Progress and alerts" width={386}>
        <Row align="center" gap={10}>
          {step < 5 && <Spinner size={18} />}
          <Text {...label}>{step} of 5 checks complete</Text>
        </Row>
        <Progress width="fill" value={step / 5} />
        <Row gap={10}>
          <Button variant="primary" disabled={step === 5}
            onClick={() => { advance(n => Math.min(5, n + 1)); setMessage(true) }}>Advance</Button>
          <Button variant="outline" onClick={() => { advance(0); setMessage(true) }}>Restart</Button>
        </Row>
        {message
          ? <Alert title={step === 5 ? 'All done' : 'Preview mode'} tone={step === 5 ? 'success' : 'accent'}
              onClose={() => setMessage(false)}>{step === 5 ? 'Every check passed.' : 'Use Advance to complete one check.'}</Alert>
          : <Button variant="link" onClick={() => setMessage(true)}>Show alert</Button>}
        <Separator />
        <Text {...label}>Loading placeholders</Text>
        <Row width="fill" align="center" gap={12}>
          <Skeleton width={40} height={40} radius={20} />
          <Column width="fill" gap={7}>
            <Skeleton width={186} height={11} />
            <Skeleton width={120} height={11} />
          </Column>
        </Row>
      </Panel>
      <Panel title="People and empty states">
        <AvatarGroup max={3}>
          <Avatar name="Alex Lee" background="#166153" color="#FFFFFF" />
          <Avatar name="Sam Wu" background="#FFD397" color={ink} />
          <Avatar name="Kim Ray" background="#C9C1FF" color={ink} />
          <Avatar name="Jo Kay" />
        </AvatarGroup>
        <Flow width="fill" gap={8}>
          <Badge tone="success">Approved</Badge>
          <Badge tone="warning">Pending</Badge>
          <Badge tone="danger">Blocked</Badge>
        </Flow>
        <Separator />
        <Column width="fill" height={190} radius={12} background="#F5F8F6" align="center" justify="center" gap={14}>
          {added
            ? <>
                <Avatar name="Rin Park" size={38} color="#FFFFFF" background={teal} />
                <Text {...label}>Rin Park joined the review</Text>
                <Button variant="outline" onClick={() => add(false)}>Remove example</Button>
              </>
            : <Empty title="No reviewers" description="Add a person to try this state.">
                <Button variant="primary" onClick={() => add(true)}>Add example</Button>
              </Empty>}
        </Column>
      </Panel>
    </>
  )
}

function Layout() {
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState(0)
  const [selected, pick] = useState(1)
  return (
    <>
      <Panel title="Grid and flow" width={386}>
        <Grid width="fill" columns={2} gap={9}>
          {['Layout', 'Content', 'Motion', 'Color'].map((name, i) =>
            <Stack key={name} width="fill" height={56} radius={10} align="center" justify="center"
              background={[mint, '#FCEBCD', '#DFEAF9', '#EAE4FF'][i]}>
              <Text {...label}>{name}</Text>
            </Stack>)}
        </Grid>
        <Flow width="fill" gap={7}>
          <Badge>First row</Badge>
          <Badge tone="accent">Flexible width</Badge>
          <LineBreak />
          <Badge tone="success">Forced line break</Badge>
        </Flow>
        <Separator />
        <Collapsible title="How it works" value={open} onChange={setOpen}>
          <Text {...caption} width="fill" maxLines={3}>Grid keeps two columns. Flow wraps its badges and starts a fresh row at the line break.</Text>
        </Collapsible>
      </Panel>
      <Panel title="Scrollable list">
        <Item name={'Page ' + (page + 1) + ' of 5'} value={'Selected item ' + selected} />
        <Scroll width="fill" height={245} gap={6} key={page}>
          {Array.from({ length: 10 }, (_, n) => {
            const id = 10 * page + n + 1
            return <Button key={id} variant={selected === id ? 'primary' : 'outline'}
              width="fill" onClick={() => pick(id)}>Item {id}</Button>
          })}
        </Scroll>
        <Pagination pages={5} value={page} onChange={setPage} />
      </Panel>
    </>
  )
}

const sections = { Controls, Inputs, Feedback, Layout }
export default function Gallery() {
  const [page, select] = useState<(typeof pages)[number]>('Controls')
  const [revision, reset] = useState(0)
  const Section = sections[page]
  return (
    <Column width="fill" height="fill" padding={22} gap={16} justify="center" background="#F3F7F4">
      <Row width="fill" height={48} align="center" gap={12}>
        <Column width={43} height={43} radius={12} align="center" justify="center" background={teal}>
          <Text fontSize={24} weight={700} color="#FFFFFF">N</Text>
        </Column>
        <Title color={ink}>Component gallery</Title>
        <Badge tone="accent">37 widgets</Badge>
        <Spacer />
        <Button variant="outline" onClick={() => reset(r => r + 1)}>Reset page</Button>
      </Row>
      <Tabs line options={pages} value={page} onChange={select} ariaLabel="Examples" />
      <Row width="fill" gap={16}>
        <Section key={revision} />
      </Row>
    </Column>
  )
}
