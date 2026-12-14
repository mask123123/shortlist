import { createContext, useContext, type ComponentProps, type ReactNode } from 'react'
import { Pressable, Text, View, StyleSheet, type TextStyle } from 'react-native'
import Feather from '@expo/vector-icons/Feather'
import { Image } from 'expo-image'

export const light = {
  paper: '#FFFFFF',
  ink: '#142647',
  muted: '#52637F',
  accent: '#065ACF',
  primary: '#0665EB',
  tint: '#EAF2FE',
  line: '#14264722',
  good: '#1457AD',
  warn: '#954812',
  bg: '#F6F8FC',
  scrim: '#071A3C66',
  glass: '#F9FBFFE0',
  edge: '#FFFFFFBA',
}
export const dark = {
  paper: '#121D32',
  ink: '#EFF5FF',
  muted: '#B0C0D9',
  accent: '#94BEFF',
  primary: '#94BEFF',
  tint: '#1F3456',
  line: '#C6DBFF30',
  good: '#91CAFF',
  warn: '#FFC194',
  bg: '#0A1222',
  scrim: '#050D1BAA',
  glass: '#101F38DF',
  edge: '#D7E8FF45',
}
export const Colors = createContext(light)
export const usePalette = () => useContext(Colors)
export const theme = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  between: { flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'space-between' },
  flex: { flex: 1, minWidth: 0 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stretch: { alignSelf: 'stretch' },
  pad: {
    paddingHorizontal: 20,
    paddingBottom: 24,
    gap: 12,
    width: '100%',
    maxWidth: 790,
    alignSelf: 'center',
  },
  card: { padding: 16, borderRadius: 14, gap: 11 },
  list: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 14 },
  title: { fontSize: 29, lineHeight: 37, fontWeight: '700', letterSpacing: -0.65 },
  h2: { fontSize: 20, lineHeight: 27, fontWeight: '600', letterSpacing: -0.3 },
  programTitle: { fontSize: 17, lineHeight: 24, fontWeight: '600' },
  subtitle: { fontSize: 16, lineHeight: 23, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 22, flexShrink: 1 },
  small: { fontSize: 13, lineHeight: 19 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    minHeight: 49,
    fontSize: 16,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
})
export type Icon = ComponentProps<typeof Feather>['name']
export function Label({
  children,
  style,
  color,
  numberOfLines,
}: {
  children: ReactNode
  style?: TextStyle | TextStyle[]
  color?: keyof typeof light
  numberOfLines?: number
}) {
  const c = usePalette()
  return (
    <Text numberOfLines={numberOfLines} style={[theme.body, { color: c[color || 'ink'] }, style]}>
      {children}
    </Text>
  )
}
export function Note({
  children,
  color = 'muted',
}: {
  children: ReactNode
  color?: keyof typeof light
}) {
  return (
    <Label style={theme.small} color={color}>
      {children}
    </Label>
  )
}
export function CampusHeader({ children }: { children: ReactNode }) {
  const c = usePalette()
  return (
    <View
      style={{
        minHeight: 148,
        borderRadius: 20,
        overflow: 'hidden',
        justifyContent: 'flex-end',
        alignItems: 'flex-start',
        padding: 12,
        backgroundColor: c.bg,
      }}
    >
      <Image
        source={require('../assets/campus.webp')}
        accessible={false}
        contentFit="cover"
        contentPosition={{ top: '43%' }}
        style={[StyleSheet.absoluteFill, { opacity: c === dark ? 0.55 : 0.93 }]}
      />
      <View
        style={{
          maxWidth: '92%',
          paddingHorizontal: 15,
          paddingVertical: 11,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: c.edge,
          backgroundColor: c.glass,
          gap: 3,
        }}
      >
        {children}
      </View>
    </View>
  )
}
export function Section({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <View style={[theme.between, { marginTop: 10 }]}>
      <Label style={theme.h2}>{text}</Label>
      {action}
    </View>
  )
}
export function Action({
  text,
  icon,
  onPress,
  disabled = false,
  primary = false,
  small = false,
}: {
  text: string
  icon?: Icon
  onPress: () => void
  disabled?: boolean
  primary?: boolean
  small?: boolean
}) {
  const c = usePalette()
  const color = primary ? c.paper : c.accent
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        theme.row,
        {
          minHeight: small ? 40 : 47,
          paddingHorizontal: small ? 13 : 17,
          paddingVertical: 8,
          borderRadius: 12,
          justifyContent: 'center',
          backgroundColor: primary ? c.primary : c.tint,
          opacity: disabled ? 0.5 : pressed ? 0.76 : 1,
        },
      ]}
    >
      {icon && <Feather name={icon} size={small ? 16 : 18} color={color} />}
      <Text
        style={{
          fontWeight: '600',
          fontSize: small ? 14 : 16,
          color,
          flexShrink: 1,
          textAlign: 'center',
        }}
      >
        {text}
      </Text>
    </Pressable>
  )
}
export function IconAction({
  icon,
  text,
  onPress,
  disabled,
  selected,
}: {
  icon: Icon
  text: string
  onPress: () => void
  disabled?: boolean
  selected?: boolean
}) {
  const c = usePalette()
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      accessibilityLabel={text}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 43,
        height: 43,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 22,
        backgroundColor: selected || pressed ? c.tint : 'transparent',
        opacity: disabled ? 0.45 : 1,
      })}
    >
      <Feather name={icon} size={21} color={selected ? c.accent : c.muted} />
    </Pressable>
  )
}
export function Segmented({
  choices,
  value,
  set,
}: {
  choices: [string, string][]
  value: string
  set: (next: string) => void
}) {
  const c = usePalette()
  return (
    <View style={{ flexDirection: 'row', backgroundColor: c.tint, borderRadius: 13, padding: 4 }}>
      {choices.map(([k, label]) => (
        <Pressable
          key={k}
          accessibilityRole="button"
          accessibilityState={{ selected: k === value }}
          onPress={() => set(k)}
          style={{
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: k === value ? c.paper : 'transparent',
            borderRadius: 10,
            minHeight: 40,
            padding: 4,
          }}
        >
          <Label
            color={k === value ? 'accent' : 'muted'}
            style={{ fontWeight: '600', fontSize: 14, textAlign: 'center' }}
          >
            {label}
          </Label>
        </Pressable>
      ))}
    </View>
  )
}
export function Box({ children }: { children: ReactNode }) {
  const c = usePalette()
  return (
    <View
      style={[
        theme.card,
        { backgroundColor: c.paper, borderWidth: StyleSheet.hairlineWidth, borderColor: c.line },
      ]}
    >
      {children}
    </View>
  )
}
export function Item({
  children,
  onPress,
  label,
}: {
  children: ReactNode
  onPress: () => void
  label?: string
}) {
  const c = usePalette()
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        theme.row,
        theme.list,
        { borderColor: c.line, opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <View style={theme.flex}>{children}</View>
      <Feather name="chevron-right" size={17} color={c.muted} />
    </Pressable>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  const c = usePalette()
  return (
    <View style={{ padding: 18, borderRadius: 12, backgroundColor: c.bg }}>
      <Label color="muted">{children}</Label>
    </View>
  )
}
