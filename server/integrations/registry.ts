import { WhatsAppAdapter } from './whatsappAdapter';
import { MyOperatorAdapter, MYOPERATOR_DEFAULT_MAPPING } from './myOperatorAdapter';
import { EasyHotelAdapter, EASY_HOTEL_DEFAULT_MAPPING } from './easyHotelAdapter';
import { AccountsAdapter, ACCOUNTS_DEFAULT_MAPPING } from './accountsAdapter';
import { IntegrationAdapter, ProviderCode } from './types';

export const adapters: Record<ProviderCode, IntegrationAdapter<never>> = {
  WHATSAPP: new WhatsAppAdapter() as unknown as IntegrationAdapter<never>,
  MYOPERATOR: new MyOperatorAdapter() as unknown as IntegrationAdapter<never>,
  EASY_HOTEL: new EasyHotelAdapter() as unknown as IntegrationAdapter<never>,
  ACCOUNTS: new AccountsAdapter() as unknown as IntegrationAdapter<never>,
};

export const whatsappAdapter = new WhatsAppAdapter();
export const myOperatorAdapter = new MyOperatorAdapter();
export const easyHotelAdapter = new EasyHotelAdapter();
export const accountsAdapter = new AccountsAdapter();

export function getDefaultMapping(provider: ProviderCode): Record<string, string> {
  if (provider === 'MYOPERATOR') return { ...MYOPERATOR_DEFAULT_MAPPING };
  if (provider === 'EASY_HOTEL') return { ...EASY_HOTEL_DEFAULT_MAPPING };
  if (provider === 'ACCOUNTS') return { ...ACCOUNTS_DEFAULT_MAPPING };
  return {};
}
