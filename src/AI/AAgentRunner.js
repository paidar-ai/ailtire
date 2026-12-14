function asList(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

function schemaFor(tool) {
    const schema = tool.inputs || tool.inputSchema || {};
    if (schema.type) return schema;
    return {type: 'object', properties: schema, additionalProperties: false};
}

function toolName(tool) {
    return typeof tool === 'string' ? tool : tool?.name || tool?.id;
}

class AAgentRunner {
    resolveTools(agent, context) {
        const requested = asList(agent.tools || agent.tool || context?.allowedTools || []);
        const tools = requested.map(value => {
            if (typeof value !== 'string') return value;
            return global.ATool?.find({name: value}) || global.ATool?.find(value);
        }).filter(Boolean);
        const allowed = asList(agent.policy?.allowedTools || context?.allowedTools || tools.map(toolName));
        return tools.filter(tool => allowed.includes(toolName(tool)));
    }

    async invokeTool(tool, inputs, context) {
        if (tool.policy?.requiresApproval || context?.policy?.requiresApprovalFor?.includes(toolName(tool))) {
            throw new Error(`Tool requires approval before execution: ${toolName(tool)}`);
        }
        if (typeof tool.fn === 'function') return tool.fn(inputs, context);
        if (tool.ref && global.AService?.call) return global.AService.call({actionName: tool.ref.toLowerCase(), opts: inputs});
        throw new Error(`Tool is not executable: ${toolName(tool)}`);
    }

    async run(agent, inputs, context = {}) {
        const tools = this.resolveTools(agent, context);
        const messages = [
            {role: 'system', content: agent.systemPrompt || agent.description || `You are the ${agent.name} agent.`},
            {role: 'user', content: JSON.stringify({inputs, event: context.event?.payload || context.event || {}})}
        ];
        const adaptor = await this.adaptor(agent);
        const toolSpecs = tools.map(tool => ({type: 'function', function: {name: toolName(tool), description: tool.description || '', parameters: schemaFor(tool)}}));

        for (let iteration = 0; iteration < (agent.policy?.maxToolCalls || 8); iteration++) {
            const response = adaptor.chatWithTools
                ? await adaptor.chatWithTools({model: agent.model, messages, tools: toolSpecs})
                : await adaptor.chat({model: agent.model, messages});
            const message = response?.choices?.[0]?.message || {content: response};
            if (!message.tool_calls?.length) return {outputs: this.parseOutput(message.content, agent.outputs)};
            messages.push(message);
            for (const call of message.tool_calls) {
                const tool = tools.find(candidate => toolName(candidate) === call.function?.name);
                if (!tool) throw new Error(`Agent requested an unavailable tool: ${call.function?.name}`);
                let args;
                try { args = JSON.parse(call.function.arguments || '{}'); } catch { throw new Error(`Invalid arguments for tool: ${call.function.name}`); }
                const result = await this.invokeTool(tool, args, context);
                messages.push({role: 'tool', tool_call_id: call.id, content: JSON.stringify(result ?? {})});
            }
        }
        throw new Error(`Agent exceeded maximum tool calls: ${agent.name}`);
    }

    async adaptor(agent) {
        if (global.ai?.chatWithTools || global.ai?.chat) return global.ai;
        const config = {...(global.ailtire?.ai || {}), model: agent.model || global.ailtire?.ai?.model};
        const Adaptor = config.adaptor;
        if (!Adaptor) throw new Error('No AI adaptor configured for agent execution');
        global.ai = new Adaptor(config);
        if (global.ai.init) await global.ai.init();
        return global.ai;
    }

    parseOutput(content, definition) {
        if (!content) return {};
        if (typeof content !== 'string') return content;
        try { return JSON.parse(content); } catch { return {text: content}; }
    }
}

module.exports = AAgentRunner;
