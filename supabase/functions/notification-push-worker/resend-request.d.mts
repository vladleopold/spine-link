export type ResendRequestInput = {
  apiKey: string;
  deliveryId: string;
  from: string;
  recipient: string;
  subject: string;
  text: string;
};

export function buildResendRequest(input: ResendRequestInput): {
  url: string;
  init: RequestInit;
};
