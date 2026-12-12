declare module 'saxen' {
  export interface SaxenTag {
    name: string
    attributes: Record<string, string>
  }

  export default class SAXParser {
    on(event: 'opentag', listener: (tag: SaxenTag) => void): void
    on(event: 'text', listener: (value: string) => void): void
    on(event: 'closetag', listener: (tag: { name: string }) => void): void
    write(xml: string): void
    end(): void
  }
}
