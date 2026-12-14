const {Kafka, logLevel} = require('kafkajs');

/**
 * Kafka adapter for the workflow event dispatcher.
 * The dispatcher owns only workflow events; application event handlers remain
 * the responsibility of the general communications adaptors.
 */
class AKafkaEventDispatcher {
    constructor(config = {}) {
        this.config = config;
        this.topic = config.topic || 'ailtire.workflow.events';
        this.kafka = new Kafka({
            clientId: config.clientId || 'ailtire-workflow-dispatcher',
            brokers: config.brokers || ['localhost:9092'],
            logLevel: config.logLevel || logLevel.NOTHING
        });
        this.producer = this.kafka.producer();
        this.consumer = this.kafka.consumer({groupId: config.groupId || 'ailtire-workflow-engine'});
        this.connected = false;
        this.consuming = false;
    }

    async connect() {
        if (this.connected) return;
        await this.producer.connect();
        await this.consumer.connect();
        await this.consumer.subscribe({topic: this.topic, fromBeginning: this.config.fromBeginning === true});
        this.connected = true;
    }

    async publish(event) {
        await this.connect();
        await this.producer.send({
            topic: this.topic,
            messages: [{key: event.id || event.type, value: JSON.stringify(event)}]
        });
    }

    async start(handler) {
        await this.connect();
        if (this.consuming) return;
        this.consuming = true;
        await this.consumer.run({
            eachMessage: async ({message}) => {
                const event = JSON.parse(message.value.toString());
                await handler(event);
            }
        });
    }

    async close() {
        if (!this.connected) return;
        await Promise.all([this.producer.disconnect(), this.consumer.disconnect()]);
        this.connected = false;
        this.consuming = false;
    }
}

module.exports = AKafkaEventDispatcher;
