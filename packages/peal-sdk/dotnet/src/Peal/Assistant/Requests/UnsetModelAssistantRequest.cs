using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record UnsetModelAssistantRequest
{
    /// <summary>
    /// The use to choose a provider and a model for.
    /// </summary>
    [JsonIgnore]
    public required AiCapability Capability { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
