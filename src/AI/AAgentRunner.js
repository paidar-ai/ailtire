function asList(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

const {intersectToolNames, schemaForTool, validateToolArguments, projectToolResult} = require('./ProtectedAgentTools');
const {consumeToolApproval} = require('./ProtectedToolApproval');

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
        const protectedExecution = context?.protected === true || agent.policy?.protected === true;
        const allowed = intersectToolNames({requested, runner: context?.runnerProfile?.allowedTools || context?.runnerAllowedTools,
            workflow: context?.workflowTools || context?.workflow?.tools, agent: agent.policy?.allowedTools,
            protectedExecution});
        if (!protectedExecution) {
            const legacyAllowed = asList(agent.policy?.allowedTools || context?.allowedTools || tools.map(toolName));
            return tools.filter(tool => legacyAllowed.includes(toolName(tool)));
        }
        return tools.filter(tool => allowed.includes(toolName(tool)));
    }

    async invokeTool(tool, inputs, context) {
        if (tool.policy?.requiresApproval || context?.policy?.requiresApprovalFor?.includes(toolName(tool))) {
            if (context?.protected !== true) throw new Error(`Tool requires approval before execution: ${toolName(tool)}`);
            consumeToolApproval({approval: context.approval, toolName: toolName(tool), args: inputs,
                principalId: context.principalId || context.identityId, actionId: context.actionId,
                now: context.now || Date.now(), consumed: context.approvalState?.consumed,
                verify: context.verifyApproval});
        }
        const safeInputs = context?.protected === true ? validateToolArguments(tool, inputs) : inputs;
        let result;
        if (typeof tool.fn === 'function') result = await tool.fn(safeInputs, context);
        else if (tool.ref && global.AService?.call) result = await global.AService.call({actionName: tool.ref.toLowerCase(), opts: safeInputs});
        else throw new Error(`Tool is not executable: ${toolName(tool)}`);
        return context?.protected === true ? projectToolResult(result, tool.outputs || tool.outputSchema) : result;
    }

    async run(agent, inputs, context = {}) {
        const tools = this.resolveTools(agent, context);
        const messages = [
            {role: 'system', content: agent.systemPrompt || agent.description || `You are the ${agent.name} agent.`},
            {role: 'user', content: JSON.stringify({inputs, event: context.event?.payload || context.event || {}})}
        ];
        const adaptor = await this.adaptor(agent);
        const toolSpecs = tools.map(tool => ({type: 'function', function: {name: toolName(tool), description: tool.description || '', parameters: schemaForTool(tool)}}));
        const protectedExecution = context?.protected === true || agent.policy?.protected === true;
        const budget = Number(agent.policy?.maxToolCalls ?? context?.maxToolCalls ?? 8);
        if (protectedExecution && (!Number.isInteger(budget) || budget < 1)) throw new Error('Protected agent tool budget is invalid');
        let calls = 0;
        const executionContext = protectedExecution
            ? {...context, approvalState: context.approvalState || {consumed: new Set()}}
            : context;

        for (let iteration = 0; iteration < budget; iteration++) {
            const response = adaptor.chatWithTools
                ? await adaptor.chatWithTools({model: agent.model, messages, tools: toolSpecs})
                : await adaptor.chat({model: agent.model, messages});
            const message = response?.choices?.[0]?.message || {content: response};
            if (!message.tool_calls?.length) return {outputs: this.parseOutput(message.content, agent.outputs)};
            if (protectedExecution && calls + message.tool_calls.length > budget) throw new Error('Protected agent exceeded tool call budget');
            messages.push(message);
            for (const call of message.tool_calls) {
                if (protectedExecution) calls++;
                const tool = tools.find(candidate => toolName(candidate) === call.function?.name);
                if (!tool) throw new Error(`Agent requested an unavailable tool: ${call.function?.name}`);
                let args;
                try { args = JSON.parse(call.function.arguments || '{}'); } catch { throw new Error(`Invalid arguments for tool: ${call.function.name}`); }
                const result = await this.invokeTool(tool, args, executionContext);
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
