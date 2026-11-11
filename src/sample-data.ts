import sampleCustomers from './assets/sample-customers.csv?raw'

export const SAMPLE_FILE_NAME = 'sample-customers.csv'
export const SAMPLE_CSV_TEXT = sampleCustomers
export const SAMPLE_FILE_BYTES = new TextEncoder().encode(sampleCustomers)
