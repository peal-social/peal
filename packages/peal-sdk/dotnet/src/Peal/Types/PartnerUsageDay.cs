using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a partner held at the end of a day (UTC).
/// </summary>
[Serializable]
public record PartnerUsageDay : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many channels were connected across the partner's workspaces and its home workspace.
    /// </summary>
    [JsonPropertyName("channels")]
    public required int Channels { get; set; }

    /// <summary>
    /// The day, in UTC, as `2026-11-10`.
    /// </summary>
    [JsonPropertyName("day")]
    public required DateOnly Day { get; set; }

    /// <summary>
    /// How many workspaces the partner owned.
    /// </summary>
    [JsonPropertyName("workspaces")]
    public required int Workspaces { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
