using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An ad account with what its boosts made through Peal commit this month, against its monthly ceiling.
/// </summary>
[Serializable]
public record AdSpending : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The ad account.
    /// </summary>
    [JsonPropertyName("account")]
    public required AdAccount Account { get; set; }

    /// <summary>
    /// What the account's boosts made through Peal commit in the current calendar month of its time zone, in its currency's minor units. Above `monthlyCeiling` when the ceiling was lowered under running boosts.
    /// </summary>
    [JsonPropertyName("committedThisMonth")]
    public required long CommittedThisMonth { get; set; }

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
