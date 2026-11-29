using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record AiCapabilityModelChange
{
    /// <summary>
    /// The use to choose a provider and a model for.
    /// </summary>
    [JsonIgnore]
    public required AiCapability Capability { get; set; }

    /// <summary>
    /// The model the provider is asked for, on one line, 200 characters at most. Every use needs one (AiModelRequired otherwise) but `composition`, which takes none: its model is always `edit`.
    /// </summary>
    [JsonPropertyName("model")]
    public string? Model { get; set; }

    /// <summary>
    /// A provider the workspace connected that offers this use.
    /// </summary>
    [JsonPropertyName("provider")]
    public required AiProvider Provider { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
