import { Injectable } from '@nestjs/common';
import { Subject, Observable } from 'rxjs';

export interface InboundBusMessage {
  agentId: string;
  senderPhone: string;
  senderName?: string;
  text: string;
  externalMessageId: string;
}

@Injectable()
export class InboundMessageBus {
  private readonly subject = new Subject<InboundBusMessage>();

  publish(message: InboundBusMessage): void {
    this.subject.next(message);
  }

  get stream$(): Observable<InboundBusMessage> {
    return this.subject.asObservable();
  }
}
