declare module 'saxen' {
  export type SaxenAttributeGetter = () => Record<string, string>
  export type SaxenEntityDecoder = (value: string) => string

  export class Parser {
    on(
      event: 'openTag',
      listener: (
        name: string,
        getAttributes: SaxenAttributeGetter,
        decodeEntities: SaxenEntityDecoder,
        selfClosing: boolean,
        getContext: () => { line: number; column: number },
      ) => void,
    ): void
    on(event: 'text', listener: (value: string, decodeEntities: SaxenEntityDecoder) => void): void
    on(event: 'closeTag', listener: (name: string) => void): void
    on(event: 'error', listener: (error: Error) => void): void
    write(xml: string): void
    end(): void
  }
}
